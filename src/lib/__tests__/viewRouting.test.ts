import { describe, expect, it } from 'vitest';
import { buildViewUrl, getPathForView, getViewFromPath, VIEW_PATHS } from '../viewRouting';

describe('viewRouting', () => {
  it('maps each view to its expected subpath', () => {
    expect(VIEW_PATHS).toEqual({
      map: '/map',
      ar: '/ar',
      qr: '/qr',
      anchor: '/list',
    });

    expect(getPathForView('map')).toBe('/map');
    expect(getPathForView('ar')).toBe('/ar');
    expect(getPathForView('qr')).toBe('/qr');
    expect(getPathForView('anchor')).toBe('/list');
  });

  it('parses subpaths back to the right view', () => {
    expect(getViewFromPath('/map')).toBe('map');
    expect(getViewFromPath('/map/')).toBe('map');
    expect(getViewFromPath('/AR')).toBe('ar');
    expect(getViewFromPath('/qr')).toBe('qr');
    expect(getViewFromPath('/list')).toBe('anchor');
    expect(getViewFromPath('/list/')).toBe('anchor');
    expect(getViewFromPath('/anchor')).toBe('anchor');
    expect(getViewFromPath('/')).toBe('map');
    expect(getViewFromPath('/unknown-route')).toBe('map');
  });

  it('builds view URLs while optionally preserving search and hash', () => {
    expect(buildViewUrl('map')).toBe('/map');
    expect(buildViewUrl('anchor')).toBe('/list');
    expect(
      buildViewUrl('map', {
        preserveSearch: '?noteId=abc123',
        preserveHash: '#top',
      })
    ).toBe('/map?noteId=abc123#top');
  });
});
