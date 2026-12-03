import { describe, expect, it } from 'vitest';
import { isExternalExtensionError } from '../externalErrors';

describe('isExternalExtensionError', () => {
  it('detects MetaMask inpage chrome-extension unhandled rejection', () => {
    const err = new Error('Failed to connect to MetaMask');
    err.name = 'i';
    err.stack =
      'i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:5361)';

    expect(isExternalExtensionError(err)).toBe(true);
  });

  it('detects errors by browser extension filename', () => {
    expect(
      isExternalExtensionError(
        new Error('Extension script failed'),
        'chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js'
      )
    ).toBe(true);

    expect(
      isExternalExtensionError(
        'Script error',
        'moz-extension://1234-5678/content.js'
      )
    ).toBe(true);

    expect(
      isExternalExtensionError(
        'Script error',
        'safari-web-extension://abcd/injected.js'
      )
    ).toBe(true);
  });

  it('detects Firefox/Safari style extension stack frames', () => {
    const err = {
      message: 'Extension failure',
      stack: 'connect@moz-extension://abcdef/inpage.js:12:4',
    };

    expect(isExternalExtensionError(err)).toBe(true);
  });

  it('does not ignore real app errors even if an extension appears deeper in the stack', () => {
    const err = new Error('Firestore permission denied');
    err.stack = [
      'Error: Firestore permission denied',
      '    at saveNote (https://spotheon.app/assets/index.js:10:20)',
      '    at wrappedFetch (chrome-extension://abcdef/hook.js:1:10)',
    ].join('\n');

    expect(isExternalExtensionError(err, 'https://spotheon.app/assets/index.js')).toBe(false);
  });
});
