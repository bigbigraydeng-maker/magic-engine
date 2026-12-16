import { describe, expect, it } from 'vitest';

import {
  clipEntry,
  lenFramesFrom,
  planStage,
  validateProvenance,
} from './stage-licensed-stock.mjs';

const baseProvenance = () => ({
  source: 'pexels',
  source_id: 'abc123',
  source_url: 'https://www.pexels.com/video/abc123/',
  license_url: 'https://www.pexels.com/license/',
  author: 'Jane Doe',
  license: 'Pexels License',
  license_checked_at: '2024-05-01',
  attribution_required: false,
  place_verified: true,
});

describe('validateProvenance', () => {
  it('happy path adds track and price_endorsement=false', () => {
    const out = validateProvenance(baseProvenance());
    expect(out.track).toBe('licensed_stock');
    expect(out.price_endorsement).toBe(false);
    expect(out.source).toBe('pexels');
    expect(out.source_id).toBe('abc123');
    expect(out.place_verified).toBe(true);
  });

  it('rejects BY-SA license', () => {
    const p = { ...baseProvenance(), license: 'CC BY-SA 4.0' };
    expect(() => validateProvenance(p)).toThrow(/BY-SA/);
  });

  it('rejects ShareAlike license', () => {
    const p = { ...baseProvenance(), license: 'Creative Commons ShareAlike' };
    expect(() => validateProvenance(p)).toThrow(/BY-SA/);
  });

  it('rejects NC license', () => {
    const p = { ...baseProvenance(), license: 'CC BY-NC 4.0' };
    expect(() => validateProvenance(p)).toThrow(/非商用/);
  });

  it('rejects non-commercial license', () => {
    const p = { ...baseProvenance(), license: 'NonCommercial 4.0' };
    expect(() => validateProvenance(p)).toThrow(/非商用/);
  });

  it('rejects http source_url', () => {
    const p = { ...baseProvenance(), source_url: 'http://example.com/x' };
    expect(() => validateProvenance(p)).toThrow(/source_url/);
  });

  it('rejects http license_url', () => {
    const p = { ...baseProvenance(), license_url: 'http://example.com/license' };
    expect(() => validateProvenance(p)).toThrow(/license_url/);
  });

  it('rejects bad date format', () => {
    const p = { ...baseProvenance(), license_checked_at: '2024/05/01' };
    expect(() => validateProvenance(p)).toThrow(/license_checked_at/);
  });

  it('rejects impossible date', () => {
    const p = { ...baseProvenance(), license_checked_at: '2024-13-40' };
    expect(() => validateProvenance(p)).toThrow(/license_checked_at/);
  });

  it('rejects missing author', () => {
    const p = { ...baseProvenance(), author: '' };
    expect(() => validateProvenance(p)).toThrow(/author/);
  });

  it('rejects unknown source', () => {
    const p = { ...baseProvenance(), source: 'shutterstock' };
    expect(() => validateProvenance(p)).toThrow(/source/);
  });

  it('rejects non-boolean place_verified', () => {
    const p = { ...baseProvenance(), place_verified: 'yes' };
    expect(() => validateProvenance(p)).toThrow(/place_verified/);
  });
});

describe('planStage', () => {
  it('builds destRel, destAbs and sidecarAbs', () => {
    const out = planStage({
      srcPath: '/tmp/clip.MP4',
      assetLibDir: '/client/remotion-assets',
      name: 'harbor-dawn',
    });
    expect(out.destRel).toBe('stock/harbor-dawn.mp4');
    expect(out.destAbs).toBe('/client/remotion-assets/stock/harbor-dawn.mp4');
    expect(out.sidecarAbs).toBe(
      '/client/remotion-assets/stock/harbor-dawn.mp4.provenance.json',
    );
  });

  it('accepts .mov and .webm', () => {
    expect(
      planStage({ srcPath: '/tmp/a.mov', assetLibDir: '/lib', name: 'a' }).destRel,
    ).toBe('stock/a.mov');
    expect(
      planStage({ srcPath: '/tmp/a.webm', assetLibDir: '/lib', name: 'a' }).destRel,
    ).toBe('stock/a.webm');
  });

  it('rejects bad name', () => {
    expect(() =>
      planStage({ srcPath: '/tmp/a.mp4', assetLibDir: '/lib', name: 'Bad Name' }),
    ).toThrow(/name/);
    expect(() =>
      planStage({ srcPath: '/tmp/a.mp4', assetLibDir: '/lib', name: '-leading' }),
    ).toThrow(/name/);
  });

  it('rejects bad extension', () => {
    expect(() =>
      planStage({ srcPath: '/tmp/a.avi', assetLibDir: '/lib', name: 'a' }),
    ).toThrow(/扩展名/);
    expect(() =>
      planStage({ srcPath: '/tmp/a', assetLibDir: '/lib', name: 'a' }),
    ).toThrow(/扩展名/);
  });
});

describe('lenFramesFrom', () => {
  it('computes frames at default fps', () => {
    expect(lenFramesFrom(2)).toBe(60);
  });

  it('clamps to 900 frames', () => {
    expect(lenFramesFrom(60)).toBe(900);
    expect(lenFramesFrom(1000)).toBe(900);
  });

  it('throws when too short', () => {
    expect(() => lenFramesFrom(0.5)).toThrow(/素材太短/);
  });

  it('respects custom fps', () => {
    expect(lenFramesFrom(1, 60)).toBe(60);
  });
});

describe('clipEntry', () => {
  it('builds a stock clip entry', () => {
    const out = clipEntry({
      destRel: 'stock/harbor-dawn.mp4',
      tag: 'harbor',
      kind: 'aerial',
      lenFrames: 120,
    });
    expect(out).toEqual({
      file: 'stock/harbor-dawn.mp4',
      tag: 'harbor',
      kind: 'aerial',
      source: 'stock',
      lenFrames: 120,
    });
  });

  it('rejects bad tag', () => {
    expect(() =>
      clipEntry({ destRel: 'stock/a.mp4', tag: 'Bad Tag', kind: 'aerial', lenFrames: 60 }),
    ).toThrow(/tag/);
    expect(() =>
      clipEntry({ destRel: 'stock/a.mp4', tag: '', kind: 'aerial', lenFrames: 60 }),
    ).toThrow(/tag/);
  });

  it('rejects bad kind', () => {
    expect(() =>
      clipEntry({ destRel: 'stock/a.mp4', tag: 'ok', kind: 'sky', lenFrames: 60 }),
    ).toThrow(/kind/);
  });
});
