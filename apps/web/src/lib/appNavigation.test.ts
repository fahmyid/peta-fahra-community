import { describe, expect, it } from 'vitest';
import { buildAppMapPath, getAppMapId, getAppPathSegment, isValidAppMapPath, normalizePath, resolveAppTab } from './appNavigation';

describe('app navigation route resolution', () => {
  it.each([
    ['/app', 'dashboard'],
    ['/app/', 'dashboard'],
    ['/app/dashboard', 'dashboard'],
    ['/app/favorites', 'favorites'],
    ['/app/share', 'share'],
    ['/app/user', 'user'],
    ['/app/setting', 'setting'],
    ['/app/setting/', 'setting'],
  ])('resolves %s to %s', (pathname, expected) => {
    expect(resolveAppTab(pathname)).toBe(expected);
  });

  it('falls back to dashboard for map ids and unknown app paths', () => {
    expect(resolveAppTab('/app/map_123')).toBe('dashboard');
    expect(resolveAppTab('/outside')).toBe('dashboard');
  });

  it('identifies only real map id paths as map routes', () => {
    expect(isValidAppMapPath('/app/map_123')).toBe(false);
    expect(isValidAppMapPath('/app/12345678-1234-1234-1234-123456789abc')).toBe(true);
    expect(isValidAppMapPath('/app/map_12345678-1234-1234-1234-123456789abc')).toBe(true);
    expect(isValidAppMapPath('/app/dashboard')).toBe(false);
    expect(getAppPathSegment('/app/map_12345678-1234-1234-1234-123456789abc')).toBe('map_12345678-1234-1234-1234-123456789abc');
    expect(getAppMapId('/app/12345678-1234-1234-1234-123456789abc')).toBe('12345678-1234-1234-1234-123456789abc');
    expect(getAppMapId('/app/map_12345678-1234-1234-1234-123456789abc')).toBe('12345678-1234-1234-1234-123456789abc');
    expect(buildAppMapPath('12345678-1234-1234-1234-123456789abc')).toBe('/app/map_12345678-1234-1234-1234-123456789abc');
  });

  it('normalizes repeated and trailing slashes', () => {
    expect(normalizePath('/app//favorites/')).toBe('/app/favorites');
  });
});
