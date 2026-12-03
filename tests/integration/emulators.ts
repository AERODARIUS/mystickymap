import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deleteApp as deleteAdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { Firestore as AdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { afterEach, beforeAll, beforeEach } from 'vitest';
import appConfig from '../../firebase-applet-config.json';
import testConfig from '../../firebase.emulators.json';

export const projectId = 'demo-spotheon';
export const appDatabase = appConfig.firestoreDatabaseId;
export const defaultDatabase = '(default)';
export const endpoints = testConfig.emulators;
const baseUrl = ({ host, port }: { host: string; port: number }) => `http://${host}:${port}`;

async function reset(url: string) {
  const response = await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(5_000) });
  if (!response.ok) {
    throw new Error(`Emulator cleanup failed (${response.status}): ${await response.text()}`);
  }
}

export function useEmulators() {
  let admin: ReturnType<typeof initializeAdminApp>;
  const clients: FirebaseApp[] = [];
  const databases = new Map<string, AdminFirestore>();

  beforeAll(async () => {
    const hosts = [
      ['FIREBASE_EMULATOR_HUB', endpoints.hub],
      ['FIREBASE_AUTH_EMULATOR_HOST', endpoints.auth],
      ['FIRESTORE_EMULATOR_HOST', endpoints.firestore],
    ] as const;
    for (const [name, endpoint] of hosts) {
      if (process.env[name] !== `${endpoint.host}:${endpoint.port}`) {
        throw new Error(`Expected a local ${name}. Run npm run test:integration.`);
      }
    }
    if (!process.env.SPOTHEON_EMULATOR_LOG) {
      throw new Error('Emulator log is unavailable. Run npm run test:integration.');
    }
    const response = await fetch(`${baseUrl(endpoints.hub)}/emulators`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Emulator Hub returned ${response.status}.`);
    const running = await response.json();
    for (const name of ['auth', 'firestore', 'functions'] as const) {
      if (running[name]?.host !== endpoints[name].host || running[name]?.port !== endpoints[name].port) {
        throw new Error(`Expected the configured local ${name} emulator.`);
      }
    }

    // Firebase CLI 15.x only passes rules for the default database at startup.
    const rulesPath = testConfig.firestore.rules;
    const rules = await readFile(rulesPath, 'utf8');
    const namedRules = await fetch(
      `${baseUrl(endpoints.firestore)}/emulator/v1/projects/${projectId}/databases/${appDatabase}:securityRules`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: { files: [{ name: rulesPath, content: rules }] } }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!namedRules.ok) throw new Error(`Could not load named database rules: ${await namedRules.text()}`);
  });

  beforeEach(async () => {
    const authUrl = baseUrl(endpoints.auth);
    const firestoreUrl = baseUrl(endpoints.firestore);
    await Promise.all([
      reset(`${authUrl}/emulator/v1/projects/${projectId}/accounts`),
      ...[appDatabase, defaultDatabase].map((database) =>
        reset(`${firestoreUrl}/emulator/v1/projects/${projectId}/databases/${database}/documents`)),
    ]);
    admin = initializeAdminApp({
      projectId,
      credential: {
        getAccessToken: async () => ({ access_token: 'owner', expires_in: 3_600 }),
      },
    }, randomUUID());
  });

  afterEach(async () => {
    await Promise.all([
      ...clients.splice(0).map((app) => deleteApp(app)),
      ...Array.from(databases.values(), (db) => db.terminate()),
    ]);
    databases.clear();
    if (admin) await deleteAdminApp(admin);
  });

  async function client(user?: { uid: string; verified: boolean }, database = appDatabase) {
    const app = initializeApp({ projectId, apiKey: 'demo-api-key' }, randomUUID());
    clients.push(app);
    const auth = getAuth(app);
    connectAuthEmulator(auth, baseUrl(endpoints.auth), { disableWarnings: true });
    const db = getFirestore(app, database);
    connectFirestoreEmulator(db, endpoints.firestore.host, endpoints.firestore.port);
    const functions = getFunctions(app);
    connectFunctionsEmulator(functions, endpoints.functions.host, endpoints.functions.port);
    if (user) {
      const email = `${user.uid}@example.test`;
      const password = 'emulator-fixture-password';
      await getAdminAuth(admin).createUser({
        uid: user.uid, email, password, emailVerified: user.verified,
      });
      await signInWithEmailAndPassword(auth, email, password);
    }
    return { auth, db, functions };
  }

  function adminDb(database = appDatabase) {
    let db = databases.get(database);
    if (!db) {
      db = new AdminFirestore({ projectId, databaseId: database });
      databases.set(database, db);
    }
    return db;
  }

  return { client, adminDb };
}
