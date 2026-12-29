const LOCAL_BROWSER_ORIGINS = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'http://[::1]:3000',
  'http://127.0.0.1:3100',
  'http://localhost:3100',
  'http://[::1]:3100',
];

function normalizeHttpOrigin(value: string | undefined, hostOnly = false): string | null {
  const candidate = value?.trim();
  if (!candidate || candidate === '*') return null;

  try {
    const url = new URL(hostOnly && !candidate.includes('://') ? `https://${candidate}` : candidate);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function allowedApiOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = (env.CORS_ORIGIN ?? '')
    .split(',')
    .map((value) => normalizeHttpOrigin(value))
    .filter((value): value is string => Boolean(value));
  const localPreview = normalizeHttpOrigin(env.PETA_WEB_PREVIEW_URL);
  const deployedHosts = [env.PRIVATE_HOST, env.SHARE_HOST]
    .map((value) => normalizeHttpOrigin(value, true))
    .filter((value): value is string => Boolean(value));

  return [...new Set([...configured, ...(localPreview ? [localPreview] : []), ...deployedHosts, ...LOCAL_BROWSER_ORIGINS])];
}
