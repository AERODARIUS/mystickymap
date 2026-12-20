import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildMetadata } from './buildMetadata.mjs';

execFileSync('git', ['diff', '--quiet', 'HEAD']);
const info = buildMetadata('production');
if (process.argv[2] === 'functions') {
  writeFileSync('functions/lib/source.json', JSON.stringify(info));
} else {
  const built = JSON.parse(readFileSync('dist/version.json', 'utf8'));
  if (built.sha !== info.sha || built.environment !== 'production' || built.version !== info.version) {
    throw new Error('Rebuild Hosting from the current clean release commit.');
  }
}
