import { Socket } from 'node:net';
import config from '../firebase.emulators.json';

const key = Symbol.for('spotheon.test.networkGuard');

if (!Socket.prototype[key]) {
  const emulators = ['hub', 'auth', 'firestore', 'functions'].map((name) => config.emulators[name]);
  const connect = Socket.prototype.connect;

  Socket.prototype.connect = function (...args) {
    const [first, second] = Array.isArray(args[0]) ? args[0] : args;
    const options = typeof first === 'object' && first !== null
      ? first
      : { port: first, host: second };
    const allowed = process.env.SPOTHEON_TEST_NETWORK === 'emulators'
      && options.path == null
      && emulators.some(({ host, port }) => options.host === host && Number(options.port) === port);

    if (!allowed) {
      throw new Error(`Test network blocked: ${options.path ?? `${options.host}:${options.port}`}`);
    }

    return connect.apply(this, args);
  };
  Object.defineProperty(Socket.prototype, key, { value: true });
}
