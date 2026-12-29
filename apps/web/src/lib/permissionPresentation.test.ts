import { describe, expect, it } from 'vitest';
import { getAccessCapabilities } from './permissionPresentation';

describe('getAccessCapabilities', () => {
  it('shows all owner capabilities from the canonical permission matrix', () => {
    expect(getAccessCapabilities('owner').every((capability) => capability.active)).toBe(true);
  });

  it('keeps user access focused on workspace content and non-destructive resources', () => {
    const capabilities = getAccessCapabilities('user');
    const unavailable = capabilities.filter((capability) => !capability.active).map((capability) => capability.label);

    expect(unavailable).toEqual([
      'Lampiran',
      'Tautan berbagi',
      'Sampah',
      'Sesi dan pengaturan',
      'Pengguna workspace',
    ]);
    expect(capabilities.find((capability) => capability.label === 'Lampiran')?.active).toBe(false);
  });
});
