export type Role = 'owner' | 'user';
export type Permission =
  | 'map:read'
  | 'map:write'
  | 'comment:write'
  | 'share:write'
  | 'settings:write'
  | 'purge:write'
  | 'attachment:read'
  | 'attachment:write'
  | 'attachment:delete'
  | 'user:manage';

const matrix: Record<Role, Permission[]> = {
  owner: [
    'map:read', 'map:write', 'comment:write', 'share:write', 'settings:write',
    'purge:write', 'attachment:read', 'attachment:write', 'attachment:delete', 'user:manage',
  ],
  user: [
    // Workspace users can work on map content and add/read resources. Destructive
    // workspace capabilities stay owner-only until scoped roles are introduced.
    'map:read', 'map:write', 'comment:write', 'attachment:read', 'attachment:write',
  ],
};

export function can(role: Role, permission: Permission): boolean {
  return matrix[role]?.includes(permission) ?? false;
}

export function assertCan(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new Error(`Forbidden: ${permission}`);
}

/** Every account is confined to its own workspace; role only changes global admin capabilities. */
export function canAccessWorkspace(role: Role, principalWorkspaceId: string, targetWorkspaceId: string): boolean {
  return principalWorkspaceId === targetWorkspaceId;
}

export function normalizeRole(value: string): Role {
  return value.trim().toLowerCase() === 'owner' ? 'owner' : 'user';
}
