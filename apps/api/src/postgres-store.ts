import { MCP_MAP_SCOPE, type McpTokenMetadata, type StoredMcpToken } from './mcp-tokens';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Prisma, PrismaClient, type MapLayout, type Role as DatabaseRole, type ShareRole as DatabaseShareRole } from '@prisma/client';
import { normalizeMapDocument, type MapDocument } from '@peta/document-schema';
import type { Role } from '@peta/permissions';
import type {
  CreateUserInput,
  UpdateUserInput,
  MapVersionEntry,
  MapVersionSummary,
  SessionEntry,
  ShareCreateInput,
  ShareCreateResult,
  ShareEntry,
  ShareLookupResult,
  ShareRole,
  UserProfile,
  WorkspaceEntry,
} from './store';
import {
  hashPassword,
  normalizeSharePassword,
  validateSharePasswordAttempt,
  validateShareToken,
  verifySharePassword,
  DocumentRevisionConflictError as RevisionConflict,
} from './store';

const WORKSPACE_ID = 'workspace-community-local';
const WORKSPACE_SLUG = 'community-local';
const prisma = new PrismaClient();

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function ownerId(): string {
  return process.env.OWNER_USER_ID?.trim() || 'owner-user-id';
}

function fromDatabaseRole(role: DatabaseRole): Role {
  return role.toLowerCase() as Role;
}

function toDatabaseShareRole(role: ShareRole): DatabaseShareRole {
  return role.toUpperCase() as DatabaseShareRole;
}

function fromDatabaseShareRole(role: DatabaseShareRole): ShareRole {
  return role.toLowerCase() as ShareRole;
}

function toLayout(layout: MapDocument['layout']): MapLayout {
  return layout.toUpperCase() as MapLayout;
}

function asDocument(value: Prisma.JsonValue, documentRevision?: number): MapDocument {
  const document = normalizeMapDocument(value, { mode: 'legacy' });
  return documentRevision === undefined
    ? document
    : normalizeMapDocument({ ...document, documentRevision }, { mode: 'legacy' });
}

function asJson(document: MapDocument): Prisma.InputJsonValue {
  return document as unknown as Prisma.InputJsonValue;
}

function encryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET?.trim() || process.env.OWNER_API_TOKEN?.trim();
  if (!secret) throw new Error('SESSION_SECRET is required for PostgreSQL share links');
  return createHash('sha256').update(`peta-share-token:${secret}`).digest();
}

function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decrypt(value: string): string {
  const [ivText, tagText, payloadText] = value.split('.');
  if (!ivText || !tagText || !payloadText) throw new Error('Invalid encrypted share token');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(payloadText, 'base64url')), decipher.final()]).toString('utf8');
}

function versionSummary(version: {
  id: string;
  mapId: string;
  actorType: string;
  actorId: string | null;
  name: string | null;
  description: string | null;
  summary: string;
  pinned: boolean;
  createdAt: Date;
  documentJson: Prisma.JsonValue;
}): MapVersionSummary {
    const document = asDocument(version.documentJson);
  return {
    id: version.id,
    mapId: version.mapId,
    ...(version.name ? { name: version.name } : {}),
    ...(version.description ? { description: version.description } : {}),
    summary: version.summary,
    actorType: version.actorType === 'user' ? 'user' : 'system',
    ...(version.actorId ? { actorId: version.actorId } : {}),
    pinned: version.pinned,
    createdAt: version.createdAt.toISOString(),
    nodeCount: document.nodes.length,
  };
}

export class PostgresBackedStore {
  private initialized = false;
  private workspaceId = WORKSPACE_ID;

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    const userId = ownerId();
    const email = (process.env.OWNER_EMAIL || 'owner@local').trim().toLowerCase();
    const displayName = (process.env.OWNER_NAME || 'Pemilik Peta Community').trim();
    const ownerPassword = process.env.OWNER_PASSWORD?.trim();
    const ownerPasswordHash = ownerPassword ? hashPassword(ownerPassword) : undefined;
    await prisma.$transaction(async (tx) => {
      await tx.user.upsert({
        where: { id: userId },
        update: { email, displayName, role: 'OWNER', ...(ownerPasswordHash ? { passwordHash: ownerPasswordHash } : {}) },
        create: { id: userId, email, displayName, role: 'OWNER', passwordHash: ownerPasswordHash ?? 'locked:no-password-set' },
      });
      const existingWorkspace = await tx.workspace.findUnique({ where: { slug: WORKSPACE_SLUG } });
      this.workspaceId = existingWorkspace?.id || WORKSPACE_ID;
      await tx.workspace.upsert({
        where: { id: this.workspaceId },
        update: { name: 'Ruang kerja pribadi', ownerId: userId },
        create: { id: this.workspaceId, slug: WORKSPACE_SLUG, name: 'Ruang kerja pribadi', ownerId: userId },
      });
      await tx.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId: this.workspaceId, userId } },
        update: { role: 'OWNER' },
        create: { workspaceId: this.workspaceId, userId, role: 'OWNER' },
      });
    });
    this.initialized = true;
  }

  /** Undefined scope means "every workspace" and is reserved for the owner. */
  private scope(workspaceId?: string): { workspaceId?: string } {
    return workspaceId ? { workspaceId } : {};
  }

  private async toProfile(user: { id: string; email: string; displayName: string; role: DatabaseRole; passwordHash: string | null }): Promise<UserProfile> {
    const workspace = await prisma.workspace.findFirst({
      where: { OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }] },
      orderBy: { createdAt: 'asc' },
    });
    return {
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      role: fromDatabaseRole(user.role),
      ...(user.passwordHash ? { passwordHash: user.passwordHash } : {}),
      ...(workspace ? { workspaceId: workspace.id } : {}),
    };
  }

  async getUserByEmail(email: string): Promise<UserProfile | null> {
    await this.initialize();
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    return user ? this.toProfile(user) : null;
  }

  async getUserById(userId: string): Promise<UserProfile | null> {
    await this.initialize();
    const user = await prisma.user.findUnique({ where: { id: userId } });
    return user ? this.toProfile(user) : null;
  }

  async getWorkspaceForUser(userId: string): Promise<WorkspaceEntry | null> {
    await this.initialize();
    const workspace = await prisma.workspace.findFirst({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } });
    if (!workspace) return null;
    return { workspaceId: workspace.id, ownerUserId: workspace.ownerId, name: workspace.name, slug: workspace.slug, createdAt: workspace.createdAt.toISOString() };
  }

  async createUser(input: CreateUserInput): Promise<UserProfile> {
    await this.initialize();
    const email = input.email.trim().toLowerCase();
    const displayName = input.displayName.trim();
    if (await prisma.user.findUnique({ where: { email } })) throw new Error('Email sudah terdaftar');
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, displayName, role: 'USER', passwordHash: hashPassword(input.password) } });
      const workspace = await tx.workspace.create({ data: { name: `Workspace ${displayName}`, slug: `ws-${user.id.slice(0, 12)}`, ownerId: user.id } });
      await tx.workspaceMember.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'USER' } });
      return { userId: user.id, email: user.email, displayName: user.displayName, role: fromDatabaseRole(user.role), passwordHash: user.passwordHash ?? 'locked:no-password-set', workspaceId: workspace.id };
    });
  }

  async listUsers(): Promise<UserProfile[]> {
    await this.initialize();
    const users = await prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
    return Promise.all(users.map((user) => this.toProfile(user)));
  }

  async updateUser(userId: string, patch: UpdateUserInput): Promise<UserProfile> {
    await this.initialize();
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) throw new Error('Pengguna tidak ditemukan');
    if (existing.role !== 'USER') throw new Error('Akun owner tidak dapat diubah dari panel');
    const data: Prisma.UserUpdateInput = {};
    if (patch.email) {
      const normalized = patch.email.trim().toLowerCase();
      const conflict = await prisma.user.findFirst({ where: { email: normalized, NOT: { id: userId } } });
      if (conflict) throw new Error('Email sudah terdaftar');
      data.email = normalized;
    }
    if (patch.displayName) data.displayName = patch.displayName.trim();
    if (patch.password) {
      if (patch.password.length < 8) throw new Error('Password minimal 8 karakter');
      data.passwordHash = hashPassword(patch.password);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: userId }, data });
      if (patch.password) await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return user;
    });
    return this.toProfile(updated);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.initialize();
    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) throw new Error('Pengguna tidak ditemukan');
    if (target.role !== 'USER') throw new Error('Akun owner tidak dapat dihapus dari panel');
    await prisma.$transaction(async (tx) => {
      const workspaceIds = (await tx.workspace.findMany({ where: { ownerId: userId }, select: { id: true } })).map((w) => w.id);
      if (workspaceIds.length) {
        await tx.shareLink.deleteMany({ where: { map: { workspaceId: { in: workspaceIds } } } });
        await tx.map.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
        await tx.attachment.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
        await tx.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
      }
      await tx.user.delete({ where: { id: userId } });
    });
  }

  async getMapWorkspaceId(mapId: string): Promise<string | null> {
    await this.initialize();
    const map = await prisma.map.findUnique({ where: { id: mapId }, select: { workspaceId: true } });
    return map?.workspaceId ?? null;
  }

  async listMcpTokens(workspaceId: string): Promise<McpTokenMetadata[]> {
    const entries = await prisma.apiKey.findMany({
      where: { workspaceId, revokedAt: null, scopes: { some: { scope: MCP_MAP_SCOPE } } },
      select: { id: true, name: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return entries.map(({ id, name, createdAt }) => ({ id, label: name, createdAt: createdAt.toISOString() }));
  }

  async createMcpToken(entry: StoredMcpToken): Promise<void> {
    await prisma.apiKey.create({
      data: {
        id: entry.id,
        workspaceId: entry.workspaceId,
        name: entry.label,
        prefix: 'peta_mcp_',
        keyHash: entry.tokenHash,
        createdAt: new Date(entry.createdAt),
        scopes: { create: { scope: MCP_MAP_SCOPE } },
      },
    });
  }

  async revokeMcpToken(id: string, workspaceId: string): Promise<void> {
    await prisma.apiKey.updateMany({
      where: { id, workspaceId, revokedAt: null, scopes: { some: { scope: MCP_MAP_SCOPE } } },
      data: { revokedAt: new Date() },
    });
  }

  async resolveMcpToken(tokenHash: string): Promise<UserProfile | null> {
    const entry = await prisma.apiKey.findUnique({
      where: {
        keyHash: tokenHash,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        scopes: { some: { scope: MCP_MAP_SCOPE } },
      },
      select: {
        workspaceId: true,
        workspace: { select: { owner: { select: { id: true, email: true, displayName: true, role: true } } } },
      },
    });
    if (!entry) return null;
    const { id, email, displayName, role } = entry.workspace.owner;
    return { userId: id, email, displayName, role: fromDatabaseRole(role), workspaceId: entry.workspaceId };
  }

  async createSession(userId: string, userAgent: string, clientIp?: string): Promise<SessionEntry> {
    await this.initialize();
    const token = randomBytes(24).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const session = await prisma.session.create({
      data: { userId, tokenHash: hash(token), userAgent, ...(clientIp ? { clientIp } : {}), lastSeenAt: now, expiresAt },
      include: { user: true },
    });
    return {
      sessionId: token,
      userId: session.userId,
      email: session.user.email,
      userAgent: session.userAgent,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      ...(session.clientIp ? { clientIp: session.clientIp } : {}),
      userRole: fromDatabaseRole(session.user.role),
    };
  }

  async getSession(tokenOrId: string): Promise<SessionEntry | null> {
    await this.initialize();
    const now = new Date();
    const session = await prisma.session.findFirst({
      where: { OR: [{ id: tokenOrId }, { tokenHash: hash(tokenOrId) }] },
      include: { user: true },
    });
    if (!session || session.revokedAt) return null;
    if (session.expiresAt <= now) {
      await prisma.session.update({ where: { id: session.id }, data: { revokedAt: now } });
      return null;
    }
    const updated = await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
    return {
      sessionId: tokenOrId === session.id ? session.id : tokenOrId,
      userId: session.userId,
      email: session.user.email,
      userAgent: session.userAgent,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: updated.lastSeenAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      ...(session.clientIp ? { clientIp: session.clientIp } : {}),
      userRole: fromDatabaseRole(session.user.role),
    };
  }

  async revokeSession(tokenOrId: string): Promise<boolean> {
    await this.initialize();
    const session = await prisma.session.findFirst({ where: { OR: [{ id: tokenOrId }, { tokenHash: hash(tokenOrId) }], revokedAt: null } });
    if (!session) return false;
    await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    return true;
  }

  async revokeAllSessionsForUser(userId: string): Promise<number> {
    await this.initialize();
    const result = await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return result.count;
  }

  async listActiveSessions(userId: string): Promise<SessionEntry[]> {
    await this.initialize();
    const now = new Date();
    await prisma.session.updateMany({ where: { userId, revokedAt: null, expiresAt: { lte: now } }, data: { revokedAt: now } });
    const sessions = await prisma.session.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: now } }, include: { user: true }, orderBy: { lastSeenAt: 'desc' } });
    return sessions.map((session) => ({
      sessionId: session.id,
      userId: session.userId,
      email: session.user.email,
      userAgent: session.userAgent,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      ...(session.clientIp ? { clientIp: session.clientIp } : {}),
      userRole: fromDatabaseRole(session.user.role),
    }));
  }

  async listMaps(workspaceId?: string): Promise<MapDocument[]> {
    await this.initialize();
    const maps = await prisma.map.findMany({
      where: { ...this.scope(workspaceId), deletedAt: null, archivedAt: null },
      orderBy: [{ pinnedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
    });
    return maps.map((map) => asDocument(map.documentJson, map.documentRevision));
  }

  async getMap(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id, ...this.scope(workspaceId), deletedAt: null, archivedAt: null } });
    return map ? asDocument(map.documentJson, map.documentRevision) : null;
  }

  private async trimVersions(tx: Prisma.TransactionClient, mapId: string): Promise<void> {
    const excess = await tx.version.findMany({ where: { mapId, pinned: false }, orderBy: { createdAt: 'desc' }, skip: 100, select: { id: true } });
    if (excess.length) await tx.version.deleteMany({ where: { id: { in: excess.map((item) => item.id) } } });
  }

  async saveMap(document: MapDocument, actorId?: string, workspaceId?: string, expectedRevision?: number): Promise<MapDocument> {
    await this.initialize();
    const normalized = normalizeMapDocument(document);
    let saved = { ...normalized, updatedAt: new Date().toISOString() };
    await prisma.$transaction(async (tx) => {
      const current = await tx.map.findUnique({ where: { id: normalized.mapId } });
      if (current && workspaceId && current.workspaceId !== workspaceId) throw new Error('Map not found');
      if (!current) {
        saved = { ...saved, documentRevision: 1 };
        await tx.map.create({ data: { id: normalized.mapId, workspaceId: workspaceId ?? this.workspaceId, title: saved.title, layout: toLayout(saved.layout), theme: saved.theme, documentJson: asJson(saved), updatedAt: new Date(saved.updatedAt) } });
        await tx.version.create({ data: { mapId: normalized.mapId, name: 'Versi awal', summary: 'Peta dibuat', actorType: actorId ? 'user' : 'system', ...(actorId ? { actorId } : {}), pinned: true, documentJson: asJson(saved) } });
      } else {
        if (expectedRevision !== undefined && current.documentRevision !== expectedRevision) {
          throw new RevisionConflict(normalized.mapId, expectedRevision, current.documentRevision);
        }
        const nextRevision = current.documentRevision + 1;
        saved = { ...saved, documentRevision: nextRevision };
        const latest = await tx.version.findFirst({ where: { mapId: normalized.mapId, name: null, actorType: 'system' }, orderBy: { createdAt: 'desc' } });
        if (!latest || Date.now() - latest.createdAt.getTime() >= 120_000) {
          await tx.version.create({ data: { mapId: normalized.mapId, summary: 'Snapshot otomatis sebelum perubahan', actorType: 'system', ...(actorId ? { actorId } : {}), documentJson: asJson(asDocument(current.documentJson, current.documentRevision)) } });
        }
        const result = expectedRevision === undefined
          ? await tx.map.updateMany({ where: { id: normalized.mapId }, data: { title: saved.title, layout: toLayout(saved.layout), theme: saved.theme, documentJson: asJson(saved), documentRevision: nextRevision, deletedAt: null, updatedAt: new Date(saved.updatedAt) } })
          : await tx.map.updateMany({ where: { id: normalized.mapId, documentRevision: expectedRevision }, data: { title: saved.title, layout: toLayout(saved.layout), theme: saved.theme, documentJson: asJson(saved), documentRevision: nextRevision, deletedAt: null, updatedAt: new Date(saved.updatedAt) } });
        if (result.count !== 1) throw new RevisionConflict(normalized.mapId, expectedRevision ?? current.documentRevision, current.documentRevision);
      }
      await this.trimVersions(tx, normalized.mapId);
    });
    return structuredClone(saved);
  }

  async listVersions(mapId: string, workspaceId?: string): Promise<MapVersionSummary[]> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id: mapId, ...this.scope(workspaceId) }, select: { id: true } });
    if (!map) return [];
    return (await prisma.version.findMany({ where: { mapId }, orderBy: { createdAt: 'desc' } })).map(versionSummary);
  }

  async getVersion(mapId: string, versionId: string, workspaceId?: string): Promise<MapVersionEntry | null> {
    await this.initialize();
    const scoped = await prisma.map.findFirst({ where: { id: mapId, ...this.scope(workspaceId) }, select: { id: true } });
    if (!scoped) return null;
    const version = await prisma.version.findFirst({ where: { id: versionId, mapId } });
    if (!version) return null;
    return { ...versionSummary(version), document: asDocument(version.documentJson) };
  }

  async createNamedVersion(mapId: string, input: { name: string; description?: string; actorId: string }, workspaceId?: string): Promise<MapVersionSummary | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null } });
    if (!map) return null;
    const version = await prisma.version.create({ data: { mapId, name: input.name, ...(input.description ? { description: input.description } : {}), summary: 'Versi disimpan manual', actorType: 'user', actorId: input.actorId, pinned: true, documentJson: asJson(asDocument(map.documentJson, map.documentRevision)) } });
    return versionSummary(version);
  }

  async restoreVersion(mapId: string, versionId: string, actorId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    return prisma.$transaction(async (tx) => {
      const map = await tx.map.findFirst({ where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null } });
      const target = await tx.version.findFirst({ where: { id: versionId, mapId } });
      if (!map || !target) return null;
      await tx.version.create({ data: { mapId, name: 'Sebelum pemulihan', summary: 'Titik aman dibuat sebelum restore', actorType: 'system', actorId, pinned: true, documentJson: asJson(asDocument(map.documentJson, map.documentRevision)) } });
      const restoredRevision = map.documentRevision + 1;
      const restored = { ...asDocument(target.documentJson), mapId, documentRevision: restoredRevision, updatedAt: new Date().toISOString() };
      await tx.map.update({ where: { id: mapId }, data: { title: restored.title, layout: toLayout(restored.layout), theme: restored.theme, documentJson: asJson(restored), documentRevision: restoredRevision } });
      await tx.version.create({ data: { mapId, name: `Dipulihkan dari ${target.name || target.createdAt.toLocaleString('id-ID')}`, summary: 'Versi lama dipulihkan', actorType: 'user', actorId, pinned: true, documentJson: asJson(restored) } });
      return restored;
    });
  }

  async deleteMap(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id, ...this.scope(workspaceId), deletedAt: null } });
    if (!map) return null;
    await prisma.map.update({ where: { id }, data: { deletedAt: new Date(), archivedAt: null, pinnedAt: null } });
    return asDocument(map.documentJson, map.documentRevision);
  }

  async listTrash(workspaceId?: string): Promise<MapDocument[]> {
    await this.initialize();
    return (await prisma.map.findMany({ where: { ...this.scope(workspaceId), deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' } })).map((map) => asDocument(map.documentJson, map.documentRevision));
  }

  async restoreTrash(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id, ...this.scope(workspaceId), deletedAt: { not: null } } });
    if (!map) return null;
    await prisma.map.update({ where: { id }, data: { deletedAt: null, purgeAt: null, archivedAt: null, pinnedAt: null } });
    return asDocument(map.documentJson, map.documentRevision);
  }

  async purgeTrash(ids: string[], workspaceId?: string): Promise<string[]> {
    await this.initialize();
    const requested = [...new Set(ids)];
    if (requested.length === 0) return [];
    return prisma.$transaction(async (tx) => {
      const trashed = await tx.map.findMany({
        where: {
          id: { in: requested },
          ...this.scope(workspaceId),
          deletedAt: { not: null },
        },
        select: { id: true },
      });
      const purgedIds = trashed.map((map) => map.id);
      if (purgedIds.length > 0) {
        await tx.map.deleteMany({
          where: {
            id: { in: purgedIds },
            ...this.scope(workspaceId),
            deletedAt: { not: null },
          },
        });
      }
      return purgedIds;
    });
  }

  async listFavorites(userId: string, workspaceId?: string): Promise<string[]> {
    await this.initialize();
    return (await prisma.favorite.findMany({ where: { userId, map: { ...this.scope(workspaceId), deletedAt: null, archivedAt: null } }, orderBy: { createdAt: 'asc' } })).map((favorite) => favorite.mapId);
  }

  async setFavorite(userId: string, mapId: string, workspaceId?: string): Promise<string[]> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null } });
    if (map) await prisma.favorite.upsert({ where: { userId_mapId: { userId, mapId } }, update: {}, create: { userId, mapId } });
    return this.listFavorites(userId, workspaceId);
  }

  async unsetFavorite(userId: string, mapId: string, workspaceId?: string): Promise<string[]> {
    await this.initialize();
    await prisma.favorite.deleteMany({ where: { userId, mapId, ...(workspaceId ? { map: { workspaceId } } : {}) } });
    return this.listFavorites(userId, workspaceId);
  }

  async listPinnedMaps(workspaceId?: string): Promise<string[]> {
    await this.initialize();
    return (await prisma.map.findMany({
      where: { ...this.scope(workspaceId), deletedAt: null, archivedAt: null, pinnedAt: { not: null } },
      orderBy: [{ pinnedAt: 'desc' }, { updatedAt: 'desc' }],
      select: { id: true },
    })).map((map) => map.id);
  }

  async setMapPinned(mapId: string, pinned: boolean, workspaceId?: string): Promise<string[] | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({
      where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null },
      select: { id: true, updatedAt: true },
    });
    if (!map) return null;
    await prisma.map.update({
      where: { id: map.id },
      data: { pinnedAt: pinned ? new Date() : null, updatedAt: map.updatedAt },
    });
    return this.listPinnedMaps(workspaceId);
  }

  async listArchivedMaps(workspaceId?: string): Promise<MapDocument[]> {
    await this.initialize();
    return (await prisma.map.findMany({
      where: { ...this.scope(workspaceId), deletedAt: null, archivedAt: { not: null } },
      orderBy: { archivedAt: 'desc' },
    })).map((map) => asDocument(map.documentJson, map.documentRevision));
  }

  async archiveMap(mapId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({
      where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null },
    });
    if (!map) return null;
    await prisma.map.update({
      where: { id: mapId },
      data: { archivedAt: new Date(), pinnedAt: null, updatedAt: map.updatedAt },
    });
    return asDocument(map.documentJson, map.documentRevision);
  }

  async restoreArchivedMap(mapId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.initialize();
    const map = await prisma.map.findFirst({
      where: { id: mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: { not: null } },
    });
    if (!map) return null;
    await prisma.map.update({
      where: { id: mapId },
      data: { archivedAt: null, pinnedAt: null, updatedAt: map.updatedAt },
    });
    return asDocument(map.documentJson, map.documentRevision);
  }

  async listSharedLinks(userId: string, workspaceId?: string): Promise<Array<ShareEntry & { mapId: string; token: string }>> {
    await this.initialize();
    const links = await prisma.shareLink.findMany({
      where: {
        revokedAt: null,
        OR: [{ createdBy: userId }, { createdBy: null }],
        ...(workspaceId ? { map: { workspaceId } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return links.flatMap((link) => {
      if (!link.tokenEncrypted) return [];
      const token = decrypt(link.tokenEncrypted);
      return [{ token, tokenHash: link.tokenHash, mapId: link.mapId, role: fromDatabaseShareRole(link.role), ...(link.createdBy ? { createdBy: link.createdBy } : {}), createdAt: link.createdAt.toISOString(), ...(link.revokedAt ? { revokedAt: link.revokedAt.toISOString() } : {}), ...(link.expiresAt ? { expiresAt: link.expiresAt.toISOString() } : {}), ...(link.passwordHash ? { passwordHash: link.passwordHash } : {}), passwordRevision: link.passwordRevision }];
    });
  }

  async createShare(input: ShareCreateInput, workspaceId?: string): Promise<ShareCreateResult> {
    await this.initialize();
    const map = await prisma.map.findFirst({ where: { id: input.mapId, ...this.scope(workspaceId), deletedAt: null, archivedAt: null } });
    if (!map) throw new Error('Map not found');
    const token = randomBytes(12).toString('base64url');
    const password = normalizeSharePassword(input.password);
    const createdAt = new Date();
    const link = await prisma.shareLink.create({ data: { mapId: input.mapId, tokenHash: hash(token), tokenEncrypted: encrypt(token), role: toDatabaseShareRole(input.role), ...(input.createdBy ? { createdBy: input.createdBy } : {}), ...(input.expiresAt ? { expiresAt: new Date(input.expiresAt) } : {}), ...(password ? { passwordHash: hashPassword(password) } : {}) } });
    return { token, entry: { token, mapId: link.mapId, role: input.role, ...(link.createdBy ? { createdBy: link.createdBy } : {}), createdAt: createdAt.toISOString(), ...(link.expiresAt ? { expiresAt: link.expiresAt.toISOString() } : {}), ...(link.passwordHash ? { passwordHash: link.passwordHash } : {}), passwordRevision: link.passwordRevision } };
  }

  async revokeShare(token: string, workspaceId?: string): Promise<boolean> {
    await this.initialize();
    validateShareToken(token);
    const target = {
      OR: [{ tokenHash: hash(token) }, { tokenHash: token }],
      ...(workspaceId ? { map: { workspaceId } } : {}),
    };
    const result = await prisma.shareLink.updateMany({
      where: { ...target, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count > 0 || Boolean(await prisma.shareLink.findFirst({
      where: { ...target, revokedAt: { not: null } }, select: { id: true },
    }));
  }

  async getShareByToken(token: string, password?: string): Promise<ShareLookupResult> {
    await this.initialize();
    validateShareToken(token);
    if (password !== undefined) validateSharePasswordAttempt(password);
    const link = await prisma.shareLink.findFirst({ where: { OR: [{ tokenHash: hash(token) }, { tokenHash: token }] }, include: { map: true } });
    if (!link || link.revokedAt) throw new Error('Shared link invalid');
    if (link.expiresAt && link.expiresAt < new Date()) throw new Error('Shared link expired');
    if (link.passwordHash) {
      if (!password) throw new Error('Password required');
      const verification = verifySharePassword(password, link.passwordHash);
      if (!verification.valid) throw new Error('Bad password');
      if (verification.needsUpgrade) {
        await prisma.shareLink.update({
          where: { id: link.id },
          data: { passwordHash: hashPassword(password) },
        });
      }
    }
    if (link.map.deletedAt || link.map.archivedAt) throw new Error('Map no longer exists');
    return { doc: asDocument(link.map.documentJson, link.map.documentRevision), role: fromDatabaseShareRole(link.role) };
  }

  async health() {
    await this.initialize();
    await prisma.$queryRaw`SELECT 1`;
    const [mapCount, archivedMapCount, activeShareCount, activeSessionCount, trashedMapCount, usersCount] = await Promise.all([
      prisma.map.count({ where: { deletedAt: null, archivedAt: null } }),
      prisma.map.count({ where: { deletedAt: null, archivedAt: { not: null } } }),
      prisma.shareLink.count({ where: { revokedAt: null } }),
      prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }),
      prisma.map.count({ where: { deletedAt: { not: null } } }),
      prisma.user.count(),
    ]);
    return { storage: 'postgres', database: 'connected', mapCount, archivedMapCount, activeShareCount, activeSessionCount, trashedMapCount, usersCount };
  }
}
