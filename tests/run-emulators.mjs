import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const serve = process.argv.includes('--serve');
const projectId = 'demo-spotheon';
const require = createRequire(import.meta.url);
const source = resolve('functions');
const stage = resolve('.firebase-test', 'functions');
const dependencies = resolve(source, 'node_modules');
const stagedDependencies = resolve(stage, 'node_modules');

if (!existsSync(dependencies)) {
  throw new Error('Run npm ci --prefix functions before running the integration tests.');
}

mkdirSync(stage, { recursive: true });
copyFileSync(resolve(source, 'package.json'), resolve(stage, 'package.json'));
if (!existsSync(stagedDependencies)) {
  symlinkSync(dependencies, stagedDependencies, 'junction');
}
if (realpathSync(stagedDependencies) !== realpathSync(dependencies)) {
  throw new Error('The staged Functions dependencies do not point to functions/node_modules.');
}

const build = spawnSync(process.execPath, [
  require.resolve('typescript/bin/tsc', { paths: [source] }),
  '--project', resolve(source, 'tsconfig.json'),
  '--outDir', resolve(stage, 'lib'),
], { stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const logPath = resolve(mkdtempSync(resolve('.firebase-test', 'run-')), 'emulators.log');
const env = {
  ...process.env,
  FUNCTIONS_DISCOVERY_TIMEOUT: '45',
  METADATA_SERVER_DETECTION: 'none',
  SPOTHEON_EMULATOR_LOG: logPath,
};
for (const name of [
  'FIREBASE_CONFIG', 'FIREBASE_TOKEN', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_APPLICATION_CREDENTIALS',
]) {
  delete env[name];
}

// Use the rules-protected default database for development. Integration tests
// intentionally exercise both the named app database and the default database.
if (serve) env.FIRESTORE_DATABASE_ID = '(default)';
else delete env.FIRESTORE_DATABASE_ID;

const firebase = spawn(process.execPath, [
  require.resolve('firebase-tools/lib/bin/firebase.js'),
  serve ? 'emulators:start' : 'emulators:exec',
  '--project', projectId,
  '--config', 'firebase.emulators.json',
  '--only', 'auth,firestore,functions',
  ...(serve ? [] : ['node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts']),
], { env, stdio: ['inherit', 'pipe', 'pipe'] });

for (const [input, output] of [[firebase.stdout, process.stdout], [firebase.stderr, process.stderr]]) {
  input.on('data', (chunk) => {
    appendFileSync(logPath, chunk);
    output.write(chunk);
  });
}
firebase.on('error', (error) => {
  console.error(error);
  process.exitCode = 1;
});
firebase.on('close', (code) => { process.exitCode = code ?? 1; });
