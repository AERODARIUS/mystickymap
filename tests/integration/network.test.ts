import { Socket } from 'node:net';
import { expect, it } from 'vitest';

it('blocks connections outside the configured emulator endpoints', () => {
  expect(() => new Socket().connect({ host: 'example.test', port: 443 })).toThrow('Test network blocked');
  expect(() => new Socket().connect({ host: '127.0.0.1', port: 443 })).toThrow('Test network blocked');
});
