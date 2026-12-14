import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALNUT_DESK_SVG } from '../src/components/common/walnutDeskSvg.js';

const count = (re) => (WALNUT_DESK_SVG.match(re) || []).length;

test('walnut desk SVG is self-contained and frames like background-size: cover', () => {
  assert.match(WALNUT_DESK_SVG, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 2816 1536" preserveAspectRatio="xMidYMid slice"/);
  assert.ok(WALNUT_DESK_SVG.endsWith('</svg>'));
  assert.doesNotMatch(WALNUT_DESK_SVG, /href=|url\((?!#)/); // no external files
  assert.ok(WALNUT_DESK_SVG.length < 120_000, `size ${WALNUT_DESK_SVG.length}`);
});

test('every referenced id is defined once', () => {
  const ids = [...WALNUT_DESK_SVG.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, ref] of WALNUT_DESK_SVG.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(ref), ref);
});

test('light grid, knots and colour tables are all there', () => {
  assert.equal(count(/<linearGradient id="wd-r\d+"/g), 19);
  assert.equal(count(/<radialGradient id="wd-k\d+"/g), 19);
  for (const m of WALNUT_DESK_SVG.matchAll(/type="table" tableValues="([^"]+)"/g)) {
    for (const v of m[1].split(' ').map(Number)) assert.ok(v >= 0 && v <= 1, m[1]);
  }
});
