import { describe, expect, it } from 'vitest';
import {
  isExternalExtensionError,
  isNonFatalMapsError,
  isNonFatalMapsMarkerError,
  isNonFatalRecaptchaError,
} from '../externalErrors';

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

describe('isNonFatalRecaptchaError', () => {
  it('detects gstatic reCAPTCHA script site key errors', () => {
    const err = new Error('Invalid site key or not loaded in api.js: 6Levx-ksAAAAAMlJHQAXAhFQixPSqJhosYhLjSTA');
    expect(
      isNonFatalRecaptchaError(
        err,
        'https://www.gstatic.com/recaptcha/releases/iIMlVqyIGPIhVKfa-y7tyNNN/recaptcha__en.js'
      )
    ).toBe(true);
    expect(isNonFatalRecaptchaError(err)).toBe(true);
  });

  it('detects empty-message Error rejections originating from recaptcha__en.js', () => {
    const err = new Error('');
    err.stack =
      'Error\n    at xY.M (https://www.gstatic.com/recaptcha/releases/iIMlVqyIGPIhVKfa-y7tyNNN/recaptcha__en.js:490:101)\n    at Array.<anonymous> (https://www.gstatic.com/recaptcha/releases/iIMlVqyIGPIhVKfa-y7tyNNN/recaptcha__en.js:681:199)';
    expect(isNonFatalRecaptchaError(err)).toBe(true);
  });

  it('detects Firebase App Check reCAPTCHA and throttle error codes', () => {
    const err = Object.assign(new Error('AppCheck: ReCAPTCHA error. (appCheck/recaptcha-error).'), {
      code: 'appCheck/recaptcha-error',
    });
    expect(isNonFatalRecaptchaError(err)).toBe(true);
  });

  it('does not swallow unrelated application errors', () => {
    expect(
      isNonFatalRecaptchaError(
        new Error('TypeError: Cannot read properties of undefined'),
        'https://spotheon.app/src/App.tsx'
      )
    ).toBe(false);
  });
});

describe('isNonFatalMapsMarkerError & isNonFatalMapsError', () => {
  it('detects Google Maps AdvancedMarkerElement getRootNode teardown TypeError', () => {
    const err = new TypeError("Cannot read properties of undefined (reading 'getRootNode')");
    err.stack =
      "TypeError: Cannot read properties of undefined (reading 'getRootNode')\n    at _.im (https://maps.googleapis.com/maps-api-v3/api/js/67/4d/main.js:214:39)\n    at set map (https://maps.googleapis.com/maps-api-v3/api/js/67/4d/marker.js:111:213)";
    expect(isNonFatalMapsMarkerError(err)).toBe(true);
    expect(isNonFatalMapsError(err)).toBe(true);
  });

  it('detects Google Maps App Check and API loader rejections', () => {
    expect(
      isNonFatalMapsError(
        new Error('Google Maps JavaScript API error: InvalidAppCheckTokenMapError')
      )
    ).toBe(true);
    expect(isNonFatalMapsError(new Error('The Google Maps JavaScript API could not load.'))).toBe(
      true
    );
  });

  it('does not match unrelated TypeErrors or app errors', () => {
    expect(isNonFatalMapsMarkerError(new TypeError("Cannot read properties of undefined (reading 'foo')"))).toBe(
      false
    );
    expect(isNonFatalMapsError(new Error('Firestore save failed'))).toBe(false);
  });
});
