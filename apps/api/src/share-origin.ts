import { lookup } from 'node:dns/promises';

function originFromUrl(value: string | undefined): string | undefined {
  const candidate = value?.trim();
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

function originFromHost(value: string | undefined): string | undefined {
  const host = value?.trim();
  if (!host || host.includes('://') || host.includes('/') || host.includes(' ')) return undefined;
  return `https://${host}`;
}

/**
 * Prefer the dedicated share host when it resolves. If that name has no DNS,
 * copied links must use the published app origin so they can be opened.
 */
export async function resolvePublicSharePageOrigin(
  env: NodeJS.ProcessEnv = process.env,
  resolveHost: (host: string) => Promise<unknown> = (host) => lookup(host),
): Promise<string | undefined> {
  const shareHost = env.SHARE_HOST?.trim();
  if (shareHost && !shareHost.includes('://') && !shareHost.includes('/') && !shareHost.includes(' ')) {
    try {
      await resolveHost(shareHost);
      return `https://${shareHost}`;
    } catch {
      // The configured share hostname is unpublished. Fall through.
    }
  }
  return originFromUrl(env.APP_URL) ?? originFromHost(env.PRIVATE_HOST);
}
