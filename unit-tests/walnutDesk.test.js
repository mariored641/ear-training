import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWalnutDesk } from '../src/utils/walnutDesk.js';
import { targetSize, closeEnough } from '../src/utils/walnutDeskCanvas.js';

const mean = (px, from, to) => {
  let s = 0;
  for (let i = from; i < to; i += 4) s += (px[i] + px[i + 1] + px[i + 2]) / 3;
  return s / ((to - from) / 4);
};

test('walnut desk is deterministic and opaque', () => {
  const a = renderWalnutDesk(80, 45);
  const b = renderWalnutDesk(80, 45);
  assert.equal(a.length, 80 * 45 * 4);
  assert.deepEqual(a, b);
  for (let i = 3; i < a.length; i += 4) assert.equal(a[i], 255);
});

test('strips rendered separately join into the full picture', () => {
  const full = renderWalnutDesk(96, 54);
  const top = renderWalnutDesk(96, 54, { rowStart: 0, rowEnd: 20 });
  const bottom = renderWalnutDesk(96, 54, { rowStart: 20, rowEnd: 54 });
  const joined = new Uint8ClampedArray(full.length);
  joined.set(top, 0);
  joined.set(bottom, top.length);
  assert.deepEqual(joined, full);
});

test('keeps the photo\'s light: bright top-left, dark right and bottom', () => {
  const w = 176;
  const h = 96;
  const px = renderWalnutDesk(w, h);
  const region = (x0, y0, x1, y1) => {
    let s = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      s += mean(px, (y * w + x0) * 4, (y * w + x1) * 4) * (x1 - x0);
      n += x1 - x0;
    }
    return s / n;
  };
  const spot = region(40, 0, 70, 20);
  assert.ok(spot > 140, `spotlight ${spot}`);
  assert.ok(region(150, 0, 176, 30) < 70);
  assert.ok(region(0, 80, 176, 96) < 60);
  const all = mean(px, 0, px.length);
  assert.ok(all > 58 && all < 78, `overall brightness ${all}`); // the photo: ~68
});

test('canvas size follows the viewport, capped for huge screens', () => {
  assert.deepEqual(targetSize(390, 844, 3), { width: 780, height: 1688 });
  const big = targetSize(2560, 1440, 2);
  assert.ok(big.width * big.height <= 2_600_000);
  assert.ok(Math.abs(big.width / big.height - 2560 / 1440) < 0.01);
  assert.ok(closeEnough({ width: 1440, height: 900 }, { width: 1460, height: 880 }));
  assert.ok(!closeEnough({ width: 1440, height: 900 }, { width: 900, height: 1440 }));
});
