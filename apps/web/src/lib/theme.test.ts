import { describe, expect, it } from 'vitest';
import { readAppearanceMode, resolveColorMode } from './theme';

describe('appearance mode', () => {
  it('accepts light, dark, and system preferences', () => {
    const storage = { getItem: () => 'light' };
    expect(readAppearanceMode(storage)).toBe('light');
    expect(resolveColorMode('dark', false)).toBe('dark');
    expect(resolveColorMode('system', true)).toBe('dark');
    expect(resolveColorMode('system', false)).toBe('light');
  });

  it('falls back to system for missing or invalid storage values', () => {
    expect(readAppearanceMode({ getItem: () => null })).toBe('system');
    expect(readAppearanceMode({ getItem: () => 'forest' })).toBe('system');
  });
});
