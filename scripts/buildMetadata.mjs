import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function buildMetadata(mode, env = process.env, git = () =>
  execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
) {
  let candidate;
  try { candidate = git(); } catch { candidate = env.GITHUB_SHA || env.COMMIT_SHA; }
  const sha = /^[0-9a-f]{40}$/i.test(candidate ?? '') ? candidate.toLowerCase() : 'local';
  const environment = mode === 'production' ? 'production' : 'development';
  if (environment === 'production' && sha === 'local') {
    throw new Error('Production builds require a Git checkout or a full COMMIT_SHA.');
  }
  return { sha, version, builtAt: new Date().toISOString(), environment };
}
