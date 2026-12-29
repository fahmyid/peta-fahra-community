import { can, type Permission, type Role } from '@peta/permissions';

interface AccessCapabilityDefinition {
  label: string;
  description: string;
  permissions: Permission[];
}

const accessCapabilityDefinitions: AccessCapabilityDefinition[] = [
  {
    label: 'Peta dan struktur',
    description: 'Membuat, mengubah, mengarsipkan, dan memulihkan peta di workspace Anda.',
    permissions: ['map:read', 'map:write'],
  },
  {
    label: 'Lampiran',
    description: 'Melihat, menambahkan, dan menghapus lampiran pada node peta.',
    permissions: ['attachment:read', 'attachment:write', 'attachment:delete'],
  },
  {
    label: 'Tautan berbagi',
    description: 'Membuat dan mencabut tautan Viewer atau Editor untuk peta.',
    permissions: ['share:write'],
  },
  {
    label: 'Sampah',
    description: 'Menghapus peta dari Sampah secara permanen.',
    permissions: ['purge:write'],
  },
  {
    label: 'Sesi dan pengaturan',
    description: 'Memuat ulang data akun dan mengelola sesi aktif.',
    permissions: ['settings:write'],
  },
  {
    label: 'Pengguna workspace',
    description: 'Menambahkan, mengubah, dan menghapus akun pengguna.',
    permissions: ['user:manage'],
  },
];

export interface AccessCapability {
  label: string;
  description: string;
  active: boolean;
}

export function getAccessCapabilities(role: Role): AccessCapability[] {
  return accessCapabilityDefinitions.map(({ label, description, permissions }) => ({
    label,
    description,
    active: permissions.every((permission) => can(role, permission)),
  }));
}
