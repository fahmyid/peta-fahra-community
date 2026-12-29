import type { McpTokenMetadata, StoredMcpToken } from './mcp-tokens';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRoot, normalizeMapDocument, type MapDocument } from '@peta/document-schema';
import type { Role } from '@peta/permissions';

export interface ShareEntry {
  token: string;
  tokenHash: string;
  mapId: string;
  role: ShareRole;
  createdBy?: string;
  createdAt: string;
  revokedAt?: string;
  expiresAt?: string;
  passwordHash?: string;
  passwordSalt?: string;
  passwordRevision: number;
}

interface PersistentState {
  maps: Record<string, MapDocument>;
  archivedMaps: Record<string, MapDocument>;
  trash: Record<string, MapDocument>;
  pinnedMapIds: string[];
  versions: Record<string, MapVersionEntry[]>;
  shareLinks: Record<string, ShareEntry>;
  users: Record<string, UserProfile>;
  sessions: Record<string, SessionEntry>;
  mcpTokens: StoredMcpToken[];
  favorites: Record<string, string[]>;
  workspaces: Record<string, WorkspaceEntry>;
  mapWorkspaces: Record<string, string>;
  archivedMapWorkspaces: Record<string, string>;
  trashWorkspaces: Record<string, string>;
}

export interface WorkspaceEntry {
  workspaceId: string;
  ownerUserId: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface MapVersionSummary {
  id: string;
  mapId: string;
  name?: string;
  description?: string;
  summary: string;
  actorType: 'user' | 'system';
  actorId?: string;
  pinned: boolean;
  createdAt: string;
  nodeCount: number;
}

export interface MapVersionEntry extends MapVersionSummary {
  document: MapDocument;
}

export interface UserProfile {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  passwordHash?: string;
  workspaceId?: string;
}

export interface CreateUserInput {
  email: string;
  displayName: string;
  password: string;
}

export interface UpdateUserInput {
  email?: string;
  displayName?: string;
  password?: string;
}

export interface SessionEntry {
  sessionId: string;
  userId: string;
  email: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
  clientIp?: string;
  userRole: Role;
}

export type ShareRole = 'viewer' | 'editor';

export interface ShareCreateInput {
  mapId: string;
  role: ShareRole;
  createdBy?: string;
  expiresAt?: string;
  password?: string;
}

export interface ShareCreateResult {
  token: string;
  entry: Omit<ShareEntry, 'tokenHash'> & { token: string };
}

export interface ShareLookupResult {
  doc: MapDocument;
  role: ShareRole;
}

export class DocumentRevisionConflictError extends Error {
  constructor(
    public readonly mapId: string,
    public readonly expectedRevision: number,
    public readonly actualRevision: number,
  ) {
    super(`Document revision conflict for ${mapId}: expected ${expectedRevision}, actual ${actualRevision}`);
    this.name = 'DocumentRevisionConflictError';
  }
}

const dataRoot = process.env.DATA_ROOT ?? path.resolve(process.cwd(), '..', '..', '.peta-data');
const statePath = path.join(dataRoot, 'api-state.json');
const initialState: PersistentState = {
  maps: {},
  archivedMaps: {},
  trash: {},
  pinnedMapIds: [],
  versions: {},
  shareLinks: {},
  users: {},
  sessions: {},
  mcpTokens: [],
  favorites: {},
  workspaces: {},
  mapWorkspaces: {},
  archivedMapWorkspaces: {},
  trashWorkspaces: {},
};

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export const SHARE_TOKEN_MAX_LENGTH = 256;
export const SHARE_PASSWORD_MAX_LENGTH = 256;
const SHARE_PASSWORD_MAX_BYTES = SHARE_PASSWORD_MAX_LENGTH * 4;

export function validateShareToken(token: string): void {
  if (!token || token.length > SHARE_TOKEN_MAX_LENGTH || Buffer.byteLength(token, 'utf8') > SHARE_TOKEN_MAX_LENGTH) {
    throw new Error('Shared link invalid');
  }
}

export function validateSharePasswordAttempt(password: string, errorMessage = 'Bad password'): void {
  if (password.length > SHARE_PASSWORD_MAX_LENGTH || Buffer.byteLength(password, 'utf8') > SHARE_PASSWORD_MAX_BYTES) {
    throw new Error(errorMessage);
  }
}

export function normalizeSharePassword(password?: string): string | undefined {
  const normalized = password?.trim();
  if (!normalized) return undefined;
  if (normalized.length < 8) {
    throw new Error('Password minimal 8 karakter');
  }
  validateSharePasswordAttempt(normalized, `Password maksimal ${SHARE_PASSWORD_MAX_LENGTH} karakter`);
  return normalized;
}

export function normalizeShareExpiry(expiresAt?: string): string | undefined {
  const normalized = expiresAt?.trim();
  if (!normalized) return undefined;
  const timestamp = Date.parse(normalized);
  if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
    throw new Error('Masa berlaku harus berupa tanggal di masa depan.');
  }
  return new Date(timestamp).toISOString();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, 64);
  return `scrypt:${salt.toString('base64url')}:${derived.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, encodedSalt, encodedExpected] = (stored ?? '').split(':');
  if (scheme !== 'scrypt' || !encodedSalt || !encodedExpected) return false;
  try {
    const salt = Buffer.from(encodedSalt, 'base64url');
    const expected = Buffer.from(encodedExpected, 'base64url');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function verifySharePassword(
  password: string,
  storedHash: string,
  legacySalt?: string,
): { valid: boolean; needsUpgrade: boolean } {
  validateSharePasswordAttempt(password);

  if (storedHash.startsWith('scrypt:')) {
    return { valid: verifyPassword(password, storedHash), needsUpgrade: false };
  }

  let salt = legacySalt;
  let expectedHex = storedHash;
  if (!salt) {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return { valid: false, needsUpgrade: false };
    salt = parts[0]!;
    expectedHex = parts[1]!;
  }
  if (!salt || !/^[a-f0-9]{64}$/i.test(expectedHex)) {
    return { valid: false, needsUpgrade: false };
  }

  const actual = createHash('sha256').update(`${salt}:${password}`).digest();
  const expected = Buffer.from(expectedHex, 'hex');
  return {
    valid: timingSafeEqual(expected, actual),
    needsUpgrade: true,
  };
}

function toVersionSummary(entry: MapVersionEntry): MapVersionSummary {
  return {
    id: entry.id,
    mapId: entry.mapId,
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.description ? { description: entry.description } : {}),
    summary: entry.summary,
    actorType: entry.actorType,
    ...(entry.actorId ? { actorId: entry.actorId } : {}),
    pinned: entry.pinned,
    createdAt: entry.createdAt,
    nodeCount: entry.nodeCount,
  };
}

function parseDate(value?: string): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeStoredDocument(value: unknown, mapId?: string): MapDocument {
  return normalizeMapDocument(value, { mode: 'legacy', ...(mapId ? { mapId } : {}) });
}

function normalizeStoredMapRecord(value: unknown): Record<string, MapDocument> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, MapDocument> = {};
  for (const [mapId, document] of Object.entries(value)) {
    try {
      result[mapId] = normalizeStoredDocument(document, mapId);
    } catch {
      const recovered = createRoot(mapId, 'Peta dipulihkan');
      recovered.nodes[0]!.notes = 'Dokumen lama rusak dan dipulihkan ke bentuk aman.';
      result[mapId] = recovered;
    }
  }
  return result;
}

function normalizeStoredVersions(value: unknown): Record<string, MapVersionEntry[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, MapVersionEntry[]> = {};
  for (const [mapId, entries] of Object.entries(value)) {
    if (!Array.isArray(entries)) continue;
    result[mapId] = entries.flatMap((entry): MapVersionEntry[] => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const version = entry as Partial<MapVersionEntry>;
      try {
        const document = normalizeStoredDocument(version.document, mapId);
        return [{
          id: typeof version.id === 'string' ? version.id.slice(0, 256) : `legacy-version-${result[mapId]?.length ?? 0}`,
          mapId,
          ...(typeof version.name === 'string' ? { name: cleanStoredMetadata(version.name, 80) } : {}),
          ...(typeof version.description === 'string' ? { description: cleanStoredMetadata(version.description, 240) } : {}),
          summary: typeof version.summary === 'string' ? cleanStoredMetadata(version.summary, 500) : 'Versi lama',
          actorType: version.actorType === 'user' ? 'user' : 'system',
          ...(typeof version.actorId === 'string' ? { actorId: cleanStoredMetadata(version.actorId, 256) } : {}),
          pinned: version.pinned === true,
          createdAt: parseDate(version.createdAt)?.toISOString() ?? document.updatedAt,
          nodeCount: document.nodes.length,
          document,
        }];
      } catch {
        return [];
      }
    }).slice(0, 100);
  }
  return result;
}

function cleanStoredMetadata(value: string, maximum: number): string {
  return [...value]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 31 && code !== 127;
    })
    .join('')
    .slice(0, maximum);
}

export class FileBackedStore {
  private state: PersistentState = structuredClone(initialState);
  private loading?: Promise<void>;
  private persistChain: Promise<void> = Promise.resolve();

  private load(): Promise<void> {
    return this.loading ??= this.initialize().catch((error: unknown) => {
      delete this.loading;
      throw error;
    });
  }

  private async initialize(): Promise<void> {
    try {
      if (!existsSync(dataRoot)) {
        await fs.mkdir(dataRoot, { recursive: true });
      }

      const raw = await fs.readFile(statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistentState>;
      this.state = {
        maps: normalizeStoredMapRecord(parsed.maps),
        archivedMaps: normalizeStoredMapRecord(parsed.archivedMaps),
        trash: normalizeStoredMapRecord(parsed.trash),
        pinnedMapIds: parsed.pinnedMapIds ?? [],
        versions: normalizeStoredVersions(parsed.versions),
        shareLinks: parsed.shareLinks ?? {},
        users: parsed.users ?? {},
        sessions: parsed.sessions ?? {},
        mcpTokens: parsed.mcpTokens ?? [],
        favorites: parsed.favorites ?? {},
        workspaces: parsed.workspaces ?? {},
        mapWorkspaces: parsed.mapWorkspaces ?? {},
        archivedMapWorkspaces: parsed.archivedMapWorkspaces ?? {},
        trashWorkspaces: parsed.trashWorkspaces ?? {},
      };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? (error as { code?: string }).code : undefined;
      if (code === 'ENOENT') {
        this.state = structuredClone(initialState);
      } else {
        const quarantinePath = `${statePath}.corrupt-${Date.now()}`;
        try {
          await fs.rename(statePath, quarantinePath);
        } catch {
          // Preserve the original error when quarantine is unavailable.
        }
        throw new Error(`Persistent API state is corrupt; refusing to reset data (${statePath})`);
      }
    }

    await this.ensureOwnerProfile();
    for (const mapId of Object.keys(this.state.maps)) {
      this.state.mapWorkspaces[mapId] ??= this.ownerWorkspaceId();
    }
    await this.ensureDemoMap();
    await this.persist();
  }

  private async persist(): Promise<void> {
    const operation = this.persistChain.then(async () => {
      await fs.mkdir(dataRoot, { recursive: true, mode: 0o700 });
      await fs.chmod(dataRoot, 0o700).catch(() => undefined);
      const payload = JSON.stringify(this.state, null, 2);
      const temporaryPath = `${statePath}.tmp-${process.pid}-${Date.now()}`;
      const handle = await fs.open(temporaryPath, 'w', 0o600);
      try {
        await handle.writeFile(payload, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temporaryPath, statePath);
      await fs.chmod(statePath, 0o600).catch(() => undefined);
    });
    this.persistChain = operation.catch(() => undefined);
    await operation;
  }

  private async ensureDemoMap(): Promise<void> {
    if (Object.keys(this.state.maps).length === 0) {
      const demo = createRoot('map_demo_root');
      demo.title = 'Peta Konsep Utama';
      demo.nodes[0]!.label = 'Peta Konsep Utama';
      demo.nodes[0]!.notes = 'Selamat datang di Peta Community.';
      this.state.maps[demo.mapId] = demo;
      this.state.mapWorkspaces[demo.mapId] = this.ownerWorkspaceId();
    }
  }

  private ownerWorkspaceId(): string {
    const ownerUserId = process.env.OWNER_USER_ID?.trim() || 'owner-user-id';
    return `workspace-${ownerUserId}`;
  }

  private async ensureOwnerProfile(): Promise<void> {
    this.getOwnerProfile();
  }

  private async pruneExpiredSessions(now = new Date()): Promise<void> {
    let changed = false;
    Object.entries(this.state.sessions).forEach(([, session]) => {
      if (session.revokedAt) return;
      if (new Date(session.expiresAt) < now) {
        session.revokedAt = new Date().toISOString();
        changed = true;
      }
    });
    if (changed) {
      await this.persist();
    }
  }

  private getOwnerProfile(): UserProfile {
    const ownerUserId = process.env.OWNER_USER_ID?.trim() || 'owner-user-id';
    const ownerEmail = (process.env.OWNER_EMAIL || 'owner@local').trim();
    const ownerName = (process.env.OWNER_NAME || 'Pemilik Peta Community').trim();

    const workspaceId = `workspace-${ownerUserId}`;
    if (!this.state.workspaces[workspaceId]) {
      this.state.workspaces[workspaceId] = {
        workspaceId,
        ownerUserId,
        name: 'Ruang kerja pribadi',
        slug: 'personal',
        createdAt: new Date().toISOString(),
      };
    }

    this.state.users[ownerUserId] = {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: ownerName || 'Pemilik Peta Community',
      role: 'owner',
      passwordHash: process.env.OWNER_PASSWORD ? hashPassword(process.env.OWNER_PASSWORD) : 'locked:no-password-set',
      workspaceId,
    };

    return this.state.users[ownerUserId]!;
  }

  async getUserByEmail(email: string): Promise<UserProfile | null> {
    await this.load();
    const normalizedEmail = email.trim().toLowerCase();
    for (const user of Object.values(this.state.users)) {
      if (user.email.toLowerCase() === normalizedEmail) {
        return { ...user };
      }
    }
    return null;
  }

  async getUserById(userId: string): Promise<UserProfile | null> {
    await this.load();
    return this.state.users[userId] ? structuredClone(this.state.users[userId]!) : null;
  }

  async getWorkspaceForUser(userId: string): Promise<WorkspaceEntry | null> {
    await this.load();
    const user = this.state.users[userId];
    if (!user || !user.workspaceId) return null;
    return this.state.workspaces[user.workspaceId] ? structuredClone(this.state.workspaces[user.workspaceId]!) : null;
  }

  async createUser(input: CreateUserInput): Promise<UserProfile> {
    await this.load();
    const normalizedEmail = input.email.trim().toLowerCase();
    if (Object.values(this.state.users).some((u) => u.email.toLowerCase() === normalizedEmail)) {
      throw new Error('Email sudah terdaftar');
    }
    const userId = randomBytes(12).toString('hex');
    const workspaceId = `workspace-${userId}`;
    this.state.workspaces[workspaceId] = {
      workspaceId,
      ownerUserId: userId,
      name: `Workspace ${input.displayName}`,
      slug: `workspace-${userId.slice(0, 8)}`,
      createdAt: new Date().toISOString(),
    };
    const user: UserProfile = {
      userId,
      email: normalizedEmail,
      displayName: input.displayName.trim(),
      role: 'user',
      passwordHash: hashPassword(input.password),
      workspaceId,
    };
    this.state.users[userId] = user;
    await this.persist();
    return structuredClone(user);
  }

  private getSessionUser(userId: string): UserProfile | null {
    return this.state.users[userId] ?? this.state.users[process.env.OWNER_USER_ID?.trim() || 'owner-user-id'] ?? null;
  }

  private normalizeSessions(now = new Date()): void {
    for (const session of Object.values(this.state.sessions)) {
      if (session.revokedAt) continue;
      if (new Date(session.expiresAt) < now) {
        session.revokedAt = now.toISOString();
      }
    }
  }

  private getSessionIdFromToken(token: string): string | null {
    const hash = createHash('sha256').update(token).digest('hex');
    if (this.state.sessions[token]) return token;
    if (this.state.sessions[hash]) return hash;
    return null;
  }

  private inWorkspace(mapId: string, workspaceId?: string): boolean {
    return !workspaceId || (this.state.mapWorkspaces[mapId] ?? this.ownerWorkspaceId()) === workspaceId;
  }

  async getMapWorkspaceId(mapId: string): Promise<string | null> {
    await this.load();
    if (!this.state.maps[mapId] && !this.state.archivedMaps[mapId] && !this.state.trash[mapId]) return null;
    return this.state.mapWorkspaces[mapId] ?? this.state.archivedMapWorkspaces[mapId] ?? this.state.trashWorkspaces[mapId] ?? this.ownerWorkspaceId();
  }

  async listUsers(): Promise<UserProfile[]> {
    await this.load();
    return Object.values(this.state.users).map((user) => ({ ...user }));
  }

  async updateUser(userId: string, patch: UpdateUserInput): Promise<UserProfile> {
    await this.load();
    const existing = this.state.users[userId];
    if (!existing) throw new Error('Pengguna tidak ditemukan');
    if (existing.role !== 'user') throw new Error('Akun owner tidak dapat diubah dari panel');
    const next: UserProfile = { ...existing };
    if (patch.email) {
      const normalized = patch.email.trim().toLowerCase();
      const conflict = Object.values(this.state.users).find(
        (other) => other.userId !== userId && other.email.toLowerCase() === normalized,
      );
      if (conflict) throw new Error('Email sudah terdaftar');
      next.email = normalized;
    }
    if (patch.displayName) next.displayName = patch.displayName.trim();
    if (patch.password) {
      if (patch.password.length < 8) throw new Error('Password minimal 8 karakter');
      next.passwordHash = hashPassword(patch.password);
      Object.values(this.state.sessions).forEach((session) => {
        if (session.userId === userId && !session.revokedAt) session.revokedAt = new Date().toISOString();
      });
    }
    this.state.users[userId] = next;
    await this.persist();
    return { ...next };
  }

  async deleteUser(userId: string): Promise<void> {
    await this.load();
    const target = this.state.users[userId];
    if (!target) throw new Error('Pengguna tidak ditemukan');
    if (target.role !== 'user') throw new Error('Akun owner tidak dapat dihapus dari panel');
    const workspaceId = target.workspaceId;
    const mapIds = new Set([
      ...Object.entries(this.state.mapWorkspaces).filter(([, id]) => id === workspaceId).map(([id]) => id),
      ...Object.entries(this.state.archivedMapWorkspaces).filter(([, id]) => id === workspaceId).map(([id]) => id),
      ...Object.entries(this.state.trashWorkspaces).filter(([, id]) => id === workspaceId).map(([id]) => id),
    ]);
    mapIds.forEach((mapId) => {
      delete this.state.maps[mapId];
      delete this.state.archivedMaps[mapId];
      delete this.state.trash[mapId];
      delete this.state.mapWorkspaces[mapId];
      delete this.state.archivedMapWorkspaces[mapId];
      delete this.state.trashWorkspaces[mapId];
      delete this.state.versions[mapId];
    });
    this.state.pinnedMapIds = this.state.pinnedMapIds.filter((mapId) => !mapIds.has(mapId));
    Object.entries(this.state.favorites).forEach(([favoriteUserId, favoriteMapIds]) => {
      this.state.favorites[favoriteUserId] = favoriteMapIds.filter((mapId) => !mapIds.has(mapId));
    });
    Object.entries(this.state.shareLinks).forEach(([token, share]) => {
      if (mapIds.has(share.mapId) || share.createdBy === userId) delete this.state.shareLinks[token];
    });
    Object.entries(this.state.sessions).forEach(([sessionId, session]) => {
      if (session.userId === userId) delete this.state.sessions[sessionId];
    });
    delete this.state.favorites[userId];
    delete this.state.users[userId];
    if (workspaceId) {
      delete this.state.workspaces[workspaceId];
      this.state.mcpTokens = this.state.mcpTokens.filter((entry) => entry.workspaceId !== workspaceId);
    }
    await this.persist();
  }

  async listMcpTokens(workspaceId: string): Promise<McpTokenMetadata[]> {
    await this.load();
    return this.state.mcpTokens
      .filter((entry) => entry.workspaceId === workspaceId)
      .map(({ id, label, createdAt }) => ({ id, label, createdAt }))
      .reverse();
  }

  async createMcpToken(entry: StoredMcpToken): Promise<void> {
    await this.load();
    if (!Object.hasOwn(this.state.workspaces, entry.workspaceId)) throw new Error('Workspace not found');
    this.state.mcpTokens.push(entry);
    try {
      await this.persist();
    } catch (error) {
      this.state.mcpTokens = this.state.mcpTokens.filter((token) => token.id !== entry.id);
      throw error;
    }
  }

  async revokeMcpToken(id: string, workspaceId: string): Promise<void> {
    await this.load();
    const index = this.state.mcpTokens.findIndex((entry) => entry.id === id && entry.workspaceId === workspaceId);
    if (index !== -1) this.state.mcpTokens.splice(index, 1);
    // A repeated revoke must persist again if the previous write failed.
    await this.persist();
  }

  async resolveMcpToken(tokenHash: string): Promise<UserProfile | null> {
    await this.load();
    const entry = this.state.mcpTokens.find((token) => token.tokenHash === tokenHash);
    if (!entry) return null;
    const userId = this.state.workspaces[entry.workspaceId]?.ownerUserId;
    const user = userId ? this.state.users[userId] : undefined;
    return user?.workspaceId === entry.workspaceId ? { ...user } : null;
  }

  async createSession(
    userId: string,
    userAgent: string,
    clientIp?: string
  ): Promise<SessionEntry> {
    await this.load();
    await this.pruneExpiredSessions();

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7).toISOString();
    const sessionId = randomBytes(24).toString('base64url');
    const user = this.getSessionUser(userId);
    if (!user) {
      throw new Error('User not found');
    }

    const session: SessionEntry = {
      sessionId,
      userId: user.userId,
      email: user.email,
      userAgent,
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt,
      userRole: user.role,
      ...(clientIp ? { clientIp } : {}),
    };
    this.state.sessions[sessionId] = session;
    await this.persist();
    return { ...session };
  }

  async getSession(sessionId: string): Promise<SessionEntry | null> {
    await this.load();
    await this.pruneExpiredSessions();
    const normalizedSessionId = this.getSessionIdFromToken(sessionId);
    if (!normalizedSessionId) return null;
    const found = this.state.sessions[normalizedSessionId];
    if (!found || found.revokedAt) return null;

    if (new Date(found.expiresAt).getTime() <= Date.now()) {
      found.revokedAt = new Date().toISOString();
      await this.persist();
      return null;
    }

    found.lastSeenAt = new Date().toISOString();
    await this.persist();
    const user = this.getSessionUser(found.userId);
    return user ? { ...found, userRole: user.role, email: user.email } : null;
  }

  async revokeSession(sessionId: string): Promise<boolean> {
    await this.load();
    const normalizedSessionId = this.getSessionIdFromToken(sessionId);
    if (!normalizedSessionId) return false;

    const session = this.state.sessions[normalizedSessionId];
    if (!session || session.revokedAt) return false;

    session.revokedAt = new Date().toISOString();
    await this.persist();
    return true;
  }

  async revokeAllSessionsForUser(userId: string): Promise<number> {
    await this.load();
    let revoked = 0;
    for (const session of Object.values(this.state.sessions)) {
      if (session.userId === userId && !session.revokedAt) {
        session.revokedAt = new Date().toISOString();
        revoked += 1;
      }
    }
    if (revoked > 0) {
      await this.persist();
    }
    return revoked;
  }

  async listActiveSessions(userId: string): Promise<SessionEntry[]> {
    await this.load();
    await this.pruneExpiredSessions();
    return Object.values(this.state.sessions)
      .filter((session) => session.userId === userId && !session.revokedAt)
      .map((session) => ({ ...session }));
  }

  async listMaps(workspaceId?: string): Promise<MapDocument[]> {
    await this.load();
    const pinned = new Set(this.state.pinnedMapIds);
    return Object.values(this.state.maps)
      .filter((doc) => this.inWorkspace(doc.mapId, workspaceId))
      .sort((a, b) => {
        const pinDifference = Number(pinned.has(b.mapId)) - Number(pinned.has(a.mapId));
        return pinDifference || b.updatedAt.localeCompare(a.updatedAt);
      })
      .map((doc) => ({ ...doc }));
  }

  async getMap(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const doc = this.state.maps[id];
    return doc && this.inWorkspace(id, workspaceId) ? { ...doc } : null;
  }

  private snapshot(mapId: string, document: MapDocument, input: {
    name?: string;
    description?: string;
    summary: string;
    actorType: 'user' | 'system';
    actorId?: string;
    pinned?: boolean;
  }): MapVersionEntry {
    const entry: MapVersionEntry = {
      id: `version_${randomBytes(12).toString('hex')}`,
      mapId,
      ...(input.name ? { name: input.name } : {}),
      ...(input.description ? { description: input.description } : {}),
      summary: input.summary,
      actorType: input.actorType,
      ...(input.actorId ? { actorId: input.actorId } : {}),
      pinned: input.pinned ?? false,
      createdAt: new Date().toISOString(),
      nodeCount: document.nodes.length,
      document: structuredClone(document),
    };
    const versions = this.state.versions[mapId] ?? [];
    this.state.versions[mapId] = [entry, ...versions].slice(0, 100);
    return entry;
  }

  async saveMap(doc: MapDocument, actorId?: string, workspaceId?: string, expectedRevision?: number): Promise<MapDocument> {
    await this.load();
    const normalized = normalizeMapDocument(doc);
    const current = this.state.maps[normalized.mapId];
    if (current && !this.inWorkspace(normalized.mapId, workspaceId)) throw new Error('Map not found');
    const actualRevision = current?.documentRevision ?? 1;
    if (current && expectedRevision !== undefined && actualRevision !== expectedRevision) {
      throw new DocumentRevisionConflictError(normalized.mapId, expectedRevision, actualRevision);
    }
    const nextRevision = current ? actualRevision + 1 : 1;
    if (!current) {
      this.snapshot(normalized.mapId, normalized, {
        name: 'Versi awal',
        summary: 'Peta dibuat',
        actorType: actorId ? 'user' : 'system',
        ...(actorId ? { actorId } : {}),
        pinned: true,
      });
    } else {
      const latestAutomatic = (this.state.versions[normalized.mapId] ?? []).find((version) => !version.name && version.actorType === 'system');
      const shouldSnapshot = !latestAutomatic || Date.now() - new Date(latestAutomatic.createdAt).getTime() >= 120_000;
      if (shouldSnapshot) {
        this.snapshot(normalized.mapId, current, {
          summary: 'Snapshot otomatis sebelum perubahan',
          actorType: 'system',
          ...(actorId ? { actorId } : {}),
        });
      }
    }
    const saved = {
      ...normalized,
      documentRevision: nextRevision,
      updatedAt: new Date().toISOString(),
    };
    this.state.maps[normalized.mapId] = saved;
    if (!current && workspaceId) this.state.mapWorkspaces[normalized.mapId] = workspaceId;
    await this.persist();
    return structuredClone(saved);
  }

  async listVersions(mapId: string, workspaceId?: string): Promise<MapVersionSummary[]> {
    await this.load();
    if (!this.inWorkspace(mapId, workspaceId)) return [];
    return (this.state.versions[mapId] ?? [])
      .map(toVersionSummary)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getVersion(mapId: string, versionId: string, workspaceId?: string): Promise<MapVersionEntry | null> {
    await this.load();
    if (!this.inWorkspace(mapId, workspaceId)) return null;
    const version = (this.state.versions[mapId] ?? []).find((entry) => entry.id === versionId);
    return version ? structuredClone(version) : null;
  }

  async createNamedVersion(mapId: string, input: { name: string; description?: string; actorId: string }, workspaceId?: string): Promise<MapVersionSummary | null> {
    await this.load();
    const current = this.state.maps[mapId];
    if (!current || !this.inWorkspace(mapId, workspaceId)) return null;
    const entry = this.snapshot(mapId, current, {
      name: input.name,
      ...(input.description ? { description: input.description } : {}),
      summary: 'Versi disimpan manual',
      actorType: 'user',
      actorId: input.actorId,
      pinned: true,
    });
    await this.persist();
    return toVersionSummary(entry);
  }

  async restoreVersion(mapId: string, versionId: string, actorId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const current = this.state.maps[mapId];
    const target = (this.state.versions[mapId] ?? []).find((entry) => entry.id === versionId);
    if (!current || !target || !this.inWorkspace(mapId, workspaceId)) return null;
    this.snapshot(mapId, current, {
      name: 'Sebelum pemulihan',
      summary: 'Titik aman dibuat sebelum restore',
      actorType: 'system',
      actorId,
      pinned: true,
    });
    const restored: MapDocument = {
      ...structuredClone(target.document),
      mapId,
      updatedAt: new Date().toISOString(),
    };
    this.state.maps[mapId] = restored;
    this.snapshot(mapId, restored, {
      name: `Dipulihkan dari ${target.name || new Date(target.createdAt).toLocaleString('id-ID')}`,
      summary: 'Versi lama dipulihkan',
      actorType: 'user',
      actorId,
      pinned: true,
    });
    await this.persist();
    return structuredClone(restored);
  }

  async deleteMap(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const doc = this.state.maps[id] ?? this.state.archivedMaps[id];
    if (!doc) return null;
    const ownerWorkspace = this.state.mapWorkspaces[id] ?? this.state.archivedMapWorkspaces[id] ?? this.ownerWorkspaceId();
    if (workspaceId && ownerWorkspace !== workspaceId) return null;
    const withDeleted = { ...doc };
    delete this.state.maps[id];
    delete this.state.archivedMaps[id];
    this.state.pinnedMapIds = this.state.pinnedMapIds.filter((mapId) => mapId !== id);
    this.state.trash[id] = withDeleted;
    this.state.trashWorkspaces[id] = ownerWorkspace;
    delete this.state.mapWorkspaces[id];
    delete this.state.archivedMapWorkspaces[id];
    await this.persist();
    return withDeleted;
  }

  async listTrash(workspaceId?: string): Promise<MapDocument[]> {
    await this.load();
    return Object.values(this.state.trash)
      .filter((doc) => !workspaceId || (this.state.trashWorkspaces[doc.mapId] ?? this.ownerWorkspaceId()) === workspaceId)
      .map((doc) => ({ ...doc }));
  }

  async restoreTrash(id: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const doc = this.state.trash[id];
    if (!doc) return null;
    if (workspaceId && (this.state.trashWorkspaces[id] ?? this.ownerWorkspaceId()) !== workspaceId) return null;
    this.state.maps[id] = doc;
    this.state.mapWorkspaces[id] = this.state.trashWorkspaces[id] ?? this.ownerWorkspaceId();
    this.state.pinnedMapIds = this.state.pinnedMapIds.filter((mapId) => mapId !== id);
    delete this.state.trash[id];
    delete this.state.trashWorkspaces[id];
    await this.persist();
    return { ...doc };
  }

  async purgeTrash(ids: string[], workspaceId?: string): Promise<string[]> {
    await this.load();
    const requested = [...new Set(ids)];
    const purgedIds = requested.filter(
      (id) =>
        Boolean(this.state.trash[id]) &&
        (!workspaceId || (this.state.trashWorkspaces[id] ?? this.ownerWorkspaceId()) === workspaceId),
    );
    if (purgedIds.length === 0) return [];
    const purged = new Set(purgedIds);
    for (const id of purgedIds) {
      delete this.state.trash[id];
      delete this.state.trashWorkspaces[id];
      delete this.state.versions[id];
    }
    this.state.pinnedMapIds = this.state.pinnedMapIds.filter((id) => !purged.has(id));
    for (const [token, share] of Object.entries(this.state.shareLinks)) {
      if (purged.has(share.mapId)) delete this.state.shareLinks[token];
    }
    for (const [userId, favoriteIds] of Object.entries(this.state.favorites)) {
      this.state.favorites[userId] = favoriteIds.filter((id) => !purged.has(id));
    }
    await this.persist();
    return purgedIds;
  }

  async listFavorites(userId: string, workspaceId?: string): Promise<string[]> {
    await this.load();
    return (this.state.favorites[userId] ?? []).filter((mapId) => Boolean(this.state.maps[mapId]) && this.inWorkspace(mapId, workspaceId));
  }

  async setFavorite(userId: string, mapId: string, workspaceId?: string): Promise<string[]> {
    await this.load();
    const current = new Set(this.state.favorites[userId] ?? []);
    if (this.state.maps[mapId] && this.inWorkspace(mapId, workspaceId)) {
      current.add(mapId);
    }
    this.state.favorites[userId] = [...current];
    await this.persist();
    return this.listFavorites(userId, workspaceId);
  }

  async unsetFavorite(userId: string, mapId: string, workspaceId?: string): Promise<string[]> {
    await this.load();
    const current = new Set(this.state.favorites[userId] ?? []);
    current.delete(mapId);
    this.state.favorites[userId] = [...current];
    await this.persist();
    return this.listFavorites(userId, workspaceId);
  }

  async listPinnedMaps(workspaceId?: string): Promise<string[]> {
    await this.load();
    return this.state.pinnedMapIds.filter((mapId) => Boolean(this.state.maps[mapId]) && this.inWorkspace(mapId, workspaceId));
  }

  async setMapPinned(mapId: string, pinned: boolean, workspaceId?: string): Promise<string[] | null> {
    await this.load();
    if (!this.state.maps[mapId] || !this.inWorkspace(mapId, workspaceId)) return null;
    const next = new Set(this.state.pinnedMapIds);
    if (pinned) next.add(mapId);
    else next.delete(mapId);
    this.state.pinnedMapIds = [...next];
    await this.persist();
    return this.listPinnedMaps(workspaceId);
  }

  async listArchivedMaps(workspaceId?: string): Promise<MapDocument[]> {
    await this.load();
    return Object.values(this.state.archivedMaps)
      .filter((doc) => !workspaceId || (this.state.archivedMapWorkspaces[doc.mapId] ?? this.ownerWorkspaceId()) === workspaceId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((doc) => ({ ...doc }));
  }

  async archiveMap(mapId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const document = this.state.maps[mapId];
    if (!document || !this.inWorkspace(mapId, workspaceId)) return null;
    delete this.state.maps[mapId];
    this.state.archivedMaps[mapId] = document;
    this.state.archivedMapWorkspaces[mapId] = this.state.mapWorkspaces[mapId] ?? this.ownerWorkspaceId();
    delete this.state.mapWorkspaces[mapId];
    this.state.pinnedMapIds = this.state.pinnedMapIds.filter((id) => id !== mapId);
    await this.persist();
    return structuredClone(document);
  }

  async restoreArchivedMap(mapId: string, workspaceId?: string): Promise<MapDocument | null> {
    await this.load();
    const document = this.state.archivedMaps[mapId];
    if (!document) return null;
    if (workspaceId && (this.state.archivedMapWorkspaces[mapId] ?? this.ownerWorkspaceId()) !== workspaceId) return null;
    delete this.state.archivedMaps[mapId];
    this.state.maps[mapId] = document;
    this.state.mapWorkspaces[mapId] = this.state.archivedMapWorkspaces[mapId] ?? this.ownerWorkspaceId();
    delete this.state.archivedMapWorkspaces[mapId];
    await this.persist();
    return structuredClone(document);
  }

  async listSharedLinks(
    userId: string,
    workspaceId?: string,
  ): Promise<Array<ShareEntry & { mapId: string; token: string }>> {
    await this.load();
    return Object.entries(this.state.shareLinks)
      .filter(([, entry]) => entry.mapId && !entry.revokedAt && entry.createdAt)
      .filter(([, entry]) => !userId || !entry.createdBy || entry.createdBy === userId)
      .filter(([, entry]) => this.inWorkspace(entry.mapId, workspaceId))
      .map(([key, entry]) => ({
        ...entry,
        mapId: entry.mapId,
        token: entry.token || key,
      }));
  }

  async createShare(input: ShareCreateInput, workspaceId?: string): Promise<ShareCreateResult> {
    await this.load();

    if (!this.state.maps[input.mapId] || !this.inWorkspace(input.mapId, workspaceId)) {
      throw new Error('Map not found');
    }

    const token = randomBytes(12).toString('base64url');
    const tokenHash = hash(token);
    const now = new Date().toISOString();
    const password = normalizeSharePassword(input.password);
    const entry: ShareEntry = {
      token,
      tokenHash,
      mapId: input.mapId,
      role: input.role,
      ...(input.createdBy?.trim() ? { createdBy: input.createdBy.trim() } : {}),
      createdAt: now,
      passwordRevision: 0,
    };
    if (input.expiresAt) {
      entry.expiresAt = input.expiresAt;
    }
    if (password) {
      entry.passwordHash = hashPassword(password);
    }

    this.state.shareLinks[tokenHash] = entry;
    await this.persist();

    return {
      token,
      entry: { ...entry, token },
    };
  }

  async revokeShare(token: string, workspaceId?: string): Promise<boolean> {
    await this.load();
    validateShareToken(token);
    const entry = this.state.shareLinks[hash(token)] ?? this.state.shareLinks[token];
    if (!entry) return false;
    if (!this.inWorkspace(entry.mapId, workspaceId)) return false;
    // A failed write can leave revokedAt set in memory.
    entry.revokedAt ??= new Date().toISOString();
    await this.persist();
    return true;
  }

  async getShareByToken(token: string, password?: string): Promise<ShareLookupResult> {
    await this.load();
    validateShareToken(token);
    if (password !== undefined) validateSharePasswordAttempt(password);
    const entry = this.state.shareLinks[hash(token)] ?? this.state.shareLinks[token];
    if (!entry || entry.revokedAt) {
      throw new Error('Shared link invalid');
    }

    const now = new Date();
    const expiresAt = parseDate(entry.expiresAt);
    if (expiresAt && expiresAt.getTime() < now.getTime()) {
      throw new Error('Shared link expired');
    }

    if (entry.passwordHash) {
      if (!password) {
        throw new Error('Password required');
      }
      const verification = verifySharePassword(password, entry.passwordHash, entry.passwordSalt);
      if (!verification.valid) {
        throw new Error('Bad password');
      }
      if (verification.needsUpgrade) {
        entry.passwordHash = hashPassword(password);
        delete entry.passwordSalt;
        await this.persist();
      }
    }

    const doc = this.state.maps[entry.mapId];
    if (!doc) {
      throw new Error('Map no longer exists');
    }

    return { doc: { ...doc }, role: entry.role };
  }

  async health() {
    await this.load();
    return {
      storage: 'file',
      dataRoot,
      mapCount: Object.keys(this.state.maps).length,
      archivedMapCount: Object.keys(this.state.archivedMaps).length,
      activeShareCount: Object.keys(this.state.shareLinks).filter((key) => {
        const entry = this.state.shareLinks[key];
        return entry ? !entry.revokedAt : false;
      }).length,
      activeSessionCount: Object.values(this.state.sessions).filter((session) => !session.revokedAt).length,
      trashedMapCount: Object.keys(this.state.trash).length,
      usersCount: Object.keys(this.state.users).length,
    };
  }
}
