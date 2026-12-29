// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLastOpenedMap, rememberLastOpenedMap } from './recentMap';

describe('last opened map preference', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('isolates users and replaces only the current user preference', () => {
    rememberLastOpenedMap('user/a', 'map_a');
    rememberLastOpenedMap('user/b', 'map_b');
    rememberLastOpenedMap('user/a', 'map_c');
    expect(readLastOpenedMap('user/a')).toBe('map_c');
    expect(readLastOpenedMap('user/b')).toBe('map_b');
    expect(readLastOpenedMap('user/c')).toBeNull();
    expect(readLastOpenedMap('')).toBeNull();
  });

  it('keeps preference storage failure from blocking map access', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(readLastOpenedMap('user/a')).toBeNull();
    expect(() => rememberLastOpenedMap('user/a', 'map_a')).not.toThrow();
  });
});
