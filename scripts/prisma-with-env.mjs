import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());

function parseEnv(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    result[trimmed.slice(0, separator)] = trimmed.slice(separator + 1).replace(/^"|"$/g, '');
  }
  return result;
}

let fileEnv = {};
for (const name of ['.env.local', '.env']) {
  try {
    fileEnv = parseEnv(readFileSync(join(root, name), 'utf8'));
    break;
  } catch {
    // Try the next supported file.
  }
}

const args = process.argv.slice(2);
if (!args.length) throw new Error('Prisma command is required.');
const result = spawnSync('pnpm', ['exec', 'prisma', ...args], {
  cwd: root,
  env: { ...process.env, ...fileEnv },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
