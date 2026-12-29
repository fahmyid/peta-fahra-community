import { createHash } from 'node:crypto';
import { validateSharePasswordAttempt, validateShareToken } from './store';

export const PUBLIC_SHARE_CACHE_CONTROL = 'private, no-store';
export const PUBLIC_SHARE_CAPABILITIES = {
  mapRead: true,
  mapWrite: false,
  commentWrite: false,
} as const;

export type PublicShareErrorCode =
  | 'SHARE_PASSWORD_REQUIRED'
  | 'SHARE_PASSWORD_INCORRECT'
  | 'SHARE_EXPIRED'
  | 'SHARE_UNAVAILABLE'
  | 'SHARE_RATE_LIMITED';

export function publicShareError(error: unknown): {
  status: 401 | 404 | 410;
  code: Exclude<PublicShareErrorCode, 'SHARE_RATE_LIMITED'>;
  message: string;
} {
  const message = error instanceof Error ? error.message : '';
  if (message === 'Password required') {
    return { status: 401, code: 'SHARE_PASSWORD_REQUIRED', message: 'Tautan ini dilindungi password.' };
  }
  if (message === 'Bad password') {
    return { status: 401, code: 'SHARE_PASSWORD_INCORRECT', message: 'Password tautan tidak cocok.' };
  }
  if (message === 'Shared link expired') {
    return { status: 410, code: 'SHARE_EXPIRED', message: 'Masa berlaku tautan sudah berakhir.' };
  }
  return { status: 404, code: 'SHARE_UNAVAILABLE', message: 'Tautan tidak tersedia atau sudah dicabut.' };
}

export function validatePublicShareCredentials(token: string, password?: string): void {
  validateShareToken(token);
  if (password !== undefined) validateSharePasswordAttempt(password);
}

function firstForwardedAddress(value: string | null): string {
  return value?.split(',')[0]?.trim() || '';
}

export function publicShareRateKey(token: string, headers: Headers): string {
  const clientIdentity =
    headers.get('cf-connecting-ip')?.trim() ||
    headers.get('x-real-ip')?.trim() ||
    firstForwardedAddress(headers.get('x-forwarded-for')) ||
    'direct';
  return createHash('sha256').update(`${token}\0${clientIdentity}`).digest('hex');
}

interface PasswordFailureState {
  failures: number;
  firstFailureAt: number;
  blockedUntil: number;
  lastSeenAt: number;
}

export interface ShareRateLimitDecision {
  limited: boolean;
  retryAfterSeconds: number;
}

export class PublicSharePasswordLimiter {
  private readonly entries = new Map<string, PasswordFailureState>();

  constructor(
    private readonly maxEntries = 5_000,
    private readonly windowMs = 15 * 60_000,
    private readonly threshold = 5,
    private readonly maxBackoffMs = 60_000,
  ) {}

  check(key: string, now = Date.now()): ShareRateLimitDecision {
    const state = this.entries.get(key);
    if (!state) return { limited: false, retryAfterSeconds: 0 };
    if (now - state.firstFailureAt >= this.windowMs) {
      this.entries.delete(key);
      return { limited: false, retryAfterSeconds: 0 };
    }
    state.lastSeenAt = now;
    if (state.blockedUntil <= now) return { limited: false, retryAfterSeconds: 0 };
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((state.blockedUntil - now) / 1_000)),
    };
  }

  registerFailure(key: string, now = Date.now()): void {
    const current = this.entries.get(key);
    const state = !current || now - current.firstFailureAt >= this.windowMs
      ? { failures: 0, firstFailureAt: now, blockedUntil: 0, lastSeenAt: now }
      : current;
    state.failures += 1;
    state.lastSeenAt = now;
    if (state.failures >= this.threshold) {
      const backoff = Math.min(this.maxBackoffMs, 1_000 * (2 ** (state.failures - this.threshold)));
      state.blockedUntil = now + backoff;
    }
    this.entries.delete(key);
    this.entries.set(key, state);
    this.enforceBound(now);
  }

  clear(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }

  private enforceBound(now: number): void {
    for (const [key, state] of this.entries) {
      if (now - state.lastSeenAt >= this.windowMs) this.entries.delete(key);
    }
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }
}
