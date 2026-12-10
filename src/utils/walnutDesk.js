/**
 * Procedural walnut desk — the home-page background, drawn in code.
 *
 * Replaces the old photographic `public/textures/desk-walnut.png` (8MB, with an
 * AI watermark in the corner). The composition is copied from that photo:
 *  - LIGHT_GRID: the photo's low-frequency brightness (warm spotlight from the
 *    top-left, dark vignette), sampled on a 33×19 grid and interpolated.
 *  - KNOTS: the photo's knots, at the same spots.
 *  - COLOR_RAMP: the photo's brightness→colour curve (walnut browns).
 * The fine texture (fibres, wavy ripple, pores, figure) is generated noise.
 *
 * Everything is laid out in the photo's own 2816×1536 "virtual" space and
 * mapped onto the viewport the way `background-size: cover;
 * background-position: center` would, so it frames like the photo did.
 *
 * Pure function (no DOM) — runs in a Web Worker or on the main thread.
 */

export const VIRTUAL_W = 2816;
export const VIRTUAL_H = 1536;

// Mean brightness (0-255) of the photo, blurred, on a 33×19 grid that spans
// the full image edge to edge.
const LIGHT_GRID = [
  [26, 34, 52, 80, 114, 148, 171, 183, 189, 192, 193, 186, 172, 154, 134, 113, 95, 81, 70, 62, 53, 48, 43, 38, 34, 31, 28, 26, 23, 21, 21, 20, 17],
  [31, 40, 58, 86, 117, 148, 171, 183, 190, 194, 193, 187, 175, 156, 138, 119, 101, 87, 75, 65, 56, 52, 48, 42, 36, 33, 30, 27, 24, 22, 21, 19, 17],
  [36, 44, 63, 89, 117, 144, 166, 179, 187, 192, 191, 185, 175, 159, 141, 123, 104, 91, 81, 72, 64, 59, 54, 47, 40, 37, 35, 31, 28, 26, 23, 21, 18],
  [38, 47, 64, 87, 112, 138, 160, 173, 182, 186, 185, 181, 172, 158, 142, 126, 109, 96, 86, 78, 70, 62, 56, 49, 43, 39, 36, 33, 30, 28, 26, 23, 20],
  [39, 48, 63, 82, 105, 128, 151, 166, 174, 178, 177, 175, 167, 153, 138, 126, 113, 99, 83, 72, 69, 64, 58, 53, 48, 43, 37, 34, 34, 32, 31, 29, 25],
  [39, 47, 61, 79, 100, 119, 141, 158, 168, 171, 169, 164, 156, 142, 130, 121, 111, 98, 82, 70, 68, 65, 60, 56, 52, 45, 37, 37, 38, 38, 39, 36, 32],
  [40, 45, 57, 76, 95, 113, 132, 148, 159, 162, 158, 146, 135, 128, 122, 116, 105, 93, 81, 72, 68, 64, 59, 55, 50, 46, 43, 42, 43, 43, 43, 41, 38],
  [37, 41, 53, 72, 90, 107, 123, 137, 146, 150, 148, 138, 128, 123, 120, 111, 98, 86, 79, 73, 66, 60, 54, 50, 48, 48, 48, 47, 47, 47, 47, 46, 44],
  [35, 41, 52, 69, 85, 101, 114, 124, 131, 136, 136, 130, 123, 118, 113, 105, 93, 82, 77, 71, 64, 58, 54, 51, 49, 49, 49, 49, 49, 49, 49, 48, 47],
  [32, 38, 48, 62, 76, 90, 103, 111, 116, 121, 123, 121, 117, 113, 107, 98, 88, 80, 73, 66, 60, 56, 54, 51, 48, 47, 47, 48, 48, 48, 47, 48, 48],
  [25, 30, 38, 50, 64, 76, 86, 94, 100, 106, 110, 110, 108, 105, 100, 90, 80, 72, 65, 58, 53, 50, 47, 46, 43, 42, 43, 44, 44, 45, 46, 48, 49],
  [23, 27, 35, 45, 57, 66, 74, 83, 91, 97, 101, 103, 101, 98, 91, 81, 74, 68, 62, 56, 51, 48, 45, 44, 43, 41, 41, 40, 41, 42, 44, 46, 47],
  [21, 26, 33, 41, 51, 58, 65, 76, 83, 87, 91, 93, 91, 88, 82, 75, 68, 63, 57, 50, 46, 45, 44, 42, 41, 40, 37, 36, 37, 38, 39, 41, 41],
  [19, 23, 30, 37, 45, 50, 58, 68, 73, 77, 81, 84, 82, 80, 76, 71, 65, 59, 53, 46, 42, 43, 43, 40, 37, 36, 34, 34, 35, 35, 35, 36, 35],
  [16, 19, 25, 32, 39, 45, 53, 61, 66, 71, 75, 77, 77, 74, 72, 68, 62, 57, 52, 47, 43, 43, 42, 38, 35, 33, 31, 31, 31, 31, 31, 29, 28],
  [12, 15, 20, 25, 32, 39, 45, 51, 58, 62, 65, 66, 67, 66, 62, 58, 53, 50, 47, 43, 40, 37, 35, 32, 31, 29, 27, 25, 25, 25, 26, 23, 21],
  [9, 11, 15, 19, 25, 31, 35, 39, 45, 49, 50, 53, 55, 54, 49, 46, 44, 43, 41, 38, 35, 32, 29, 25, 25, 23, 21, 20, 19, 19, 18, 17, 16],
  [7, 9, 10, 13, 19, 23, 26, 29, 33, 36, 39, 42, 44, 44, 41, 41, 40, 36, 34, 31, 29, 28, 26, 23, 21, 19, 18, 17, 16, 15, 15, 14, 14],
  [8, 8, 7, 12, 17, 20, 22, 25, 29, 31, 34, 36, 38, 38, 36, 37, 36, 33, 29, 27, 25, 24, 25, 22, 20, 18, 17, 18, 15, 13, 14, 15, 13],
];
const GRID_W = 33;
const GRID_H = 19;

// Brightness (mean of R,G,B) → walnut colour, measured from the photo.
const COLOR_RAMP = [
  [0, 10, 3, 1], [16, 30, 15, 6], [32, 53, 29, 14], [48, 74, 44, 25],
  [64, 96, 58, 36], [80, 117, 73, 49], [96, 136, 89, 62], [112, 155, 104, 75],
  [128, 173, 120, 90], [144, 190, 137, 105], [160, 206, 153, 120],
  [176, 221, 170, 136], [192, 234, 187, 153], [208, 246, 204, 170],
  [224, 254, 220, 186], [255, 255, 236, 206],
];

// Knots in virtual px: x, y, half-width, half-height, darkness (0-1), core.
const KNOTS = [
  [1050, 524, 95, 26, 0.85, 1],
  [2236, 456, 90, 26, 0.8, 1],
  [1747, 1072, 105, 34, 1.0, 1],
  [1736, 98, 55, 18, 0.7, 1],
  [1292, 1362, 85, 22, 0.75, 1],
  [2150, 504, 30, 10, 0.55, 1],
  [1862, 1330, 70, 18, 0.45, 0],
  [1640, 368, 70, 22, 0.45, 0],
  [720, 1162, 18, 8, 0.55, 1],
  [482, 1160, 14, 7, 0.45, 1],
  [1556, 536, 9, 6, 0.6, 1],
  [1550, 620, 8, 5, 0.55, 1],
  [1553, 662, 8, 5, 0.55, 1],
  [1558, 722, 9, 6, 0.55, 1],
  [2502, 500, 10, 6, 0.5, 1],
  [1942, 594, 10, 6, 0.5, 1],
  [2380, 1362, 50, 14, 0.4, 0],
  [2760, 1282, 60, 16, 0.4, 0],
  [1300, 470, 120, 30, 0.25, 0],
];

// Keeps the average brightness equal to LIGHT_GRID once detail is added.
const DETAIL_BIAS = 0.04;

// Plank joints: y (virtual px), tone step (upper plank lighter), dark line.
const SEAMS = [
  [766, 0.11, 0.22],
  [296, 0.03, 0.1],
];

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = t;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// 2D gradient noise (Perlin-style), output roughly in [-1, 1].
function makeNoise(seed) {
  const rand = mulberry32(seed);
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = p[i]; p[i] = p[j]; p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256);
  const gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = rand() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  return (x, y) => {
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const xi = xf & 255;
    const yi = yf & 255;
    const dx = x - xf;
    const dy = y - yf;
    const u = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
    const v = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
    const a = perm[xi] + yi;
    const b = perm[xi + 1] + yi;
    const h00 = perm[a];
    const h01 = perm[a + 1];
    const h10 = perm[b];
    const h11 = perm[b + 1];
    const n00 = gx[h00] * dx + gy[h00] * dy;
    const n10 = gx[h10] * (dx - 1) + gy[h10] * dy;
    const n01 = gx[h01] * dx + gy[h01] * (dy - 1);
    const n11 = gx[h11] * (dx - 1) + gy[h11] * (dy - 1);
    const nx0 = n00 + u * (n10 - n00);
    const nx1 = n01 + u * (n11 - n01);
    return (nx0 + v * (nx1 - nx0)) * 1.41;
  };
}

function buildColorLut() {
  const lut = new Uint8ClampedArray(256 * 3);
  let k = 0;
  for (let l = 0; l < 256; l++) {
    while (k < COLOR_RAMP.length - 2 && l > COLOR_RAMP[k + 1][0]) k++;
    const [l0, r0, g0, b0] = COLOR_RAMP[k];
    const [l1, r1, g1, b1] = COLOR_RAMP[k + 1];
    const t = Math.min(1, Math.max(0, (l - l0) / (l1 - l0)));
    lut[l * 3] = r0 + (r1 - r0) * t;
    lut[l * 3 + 1] = g0 + (g1 - g0) * t;
    lut[l * 3 + 2] = b0 + (b1 - b0) * t;
  }
  return lut;
}

// Catmull-Rom interpolation of the light grid at virtual coords.
function cubic(p0, p1, p2, p3, t) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
function sampleLight(X, Y) {
  const gxp = Math.min(GRID_W - 1, Math.max(0, (X / VIRTUAL_W) * (GRID_W - 1)));
  const gyp = Math.min(GRID_H - 1, Math.max(0, (Y / VIRTUAL_H) * (GRID_H - 1)));
  const ix = Math.floor(gxp);
  const iy = Math.floor(gyp);
  const tx = gxp - ix;
  const ty = gyp - iy;
  const row = (j) => {
    const r = LIGHT_GRID[Math.min(GRID_H - 1, Math.max(0, j))];
    const c = (i) => r[Math.min(GRID_W - 1, Math.max(0, i))];
    return cubic(c(ix - 1), c(ix), c(ix + 1), c(ix + 2), tx);
  };
  return cubic(row(iy - 1), row(iy), row(iy + 1), row(iy + 2), ty);
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Render the desk for a width×height viewport (framed like
 * `background-size: cover; background-position: center`).
 * Renders rows [rowStart, rowEnd) only, so the work can be split across
 * workers. Returns RGBA bytes for those rows.
 */
export function renderWalnutDesk(width, height, { rowStart = 0, rowEnd = height, seed = 20261 } = {}) {
  const rows = rowEnd - rowStart;
  const out = new Uint8ClampedArray(width * rows * 4);
  const lut = buildColorLut();
  const n1 = makeNoise(seed);
  const n2 = makeNoise(seed + 1);
  const n3 = makeNoise(seed + 2);
  const n4 = makeNoise(seed + 3);

  const scale = Math.max(width / VIRTUAL_W, height / VIRTUAL_H); // out px per virtual px
  const offX = (VIRTUAL_W * scale - width) / 2;
  const offY = (VIRTUAL_H * scale - height) / 2;
  const inv = 1 / scale;

  // Level of detail: fade out features thinner than ~1.5 output pixels,
  // so small screens get a clean downsample instead of aliasing shimmer.
  const lod = (wavelength) => smoothstep(0.5, 1.8, wavelength * scale);
  const wFiberFine = lod(2.2);
  const wFiber = lod(4.5);
  const wPore = lod(3);
  const wRipple = lod(9);

  const knots = KNOTS.map(([kx, ky, rx, ry, dark, core]) => ({
    kx, ky, rx, ry, dark, core,
    reachX: rx * 4, reachY: ry * 7,
  }));

  // Per-column values (depend on X only).
  const colX = new Float32Array(width);
  for (let px = 0; px < width; px++) colX[px] = (px + offX + 0.5) * inv;
  const seamWobble = SEAMS.map((_, si) => {
    const w = new Float32Array(width);
    for (let px = 0; px < width; px++) w[px] = 4 * n1(colX[px] / 900, 3.7 + si);
    return w;
  });

  // Light is smooth: sample every LIGHT_STEP px along the row and interpolate.
  const LIGHT_STEP = 8;
  const lightRow = new Float32Array(Math.ceil(width / LIGHT_STEP) + 2);
  const rowKnots = [];

  let p = 0;
  for (let py = rowStart; py < rowEnd; py++) {
    const Y = (py + offY + 0.5) * inv;
    for (let i = 0; i < lightRow.length; i++) {
      lightRow[i] = sampleLight((Math.min(width - 1, i * LIGHT_STEP) + offX + 0.5) * inv, Y);
    }
    rowKnots.length = 0;
    for (let k = 0; k < knots.length; k++) {
      const dyk = Y - knots[k].ky;
      if (dyk <= knots[k].reachY && dyk >= -knots[k].reachY) rowKnots.push(knots[k]);
    }

    for (let px = 0; px < width; px++) {
      const X = colX[px];

      // --- grain flow: gentle large-scale waviness of the grain lines ---
      let wy = Y
        + 26 * n1(X / 760, Y / 300)
        + 5 * n2(X / 230, Y / 110);

      // --- knots: grain lines swell around each knot ---
      let knotDark = 0;
      let knotRing = 0;
      for (let k = 0; k < rowKnots.length; k++) {
        const kn = rowKnots[k];
        const dx = X - kn.kx;
        if (dx > kn.reachX || dx < -kn.reachX) continue;
        const dy = Y - kn.ky;
        const ex = dx / kn.rx;
        const ey = dy / kn.ry;
        const r = Math.sqrt(ex * ex + ey * ey);
        // push lines away from the knot centre (eye shape)
        wy -= Math.sign(dy) * kn.ry * 1.3 * Math.exp(-ex * ex * 0.4) * Math.exp(-Math.abs(ey) * 0.7);
        // shadowy eye + near-black core
        const eye = smoothstep(1.15, 0.55, r);
        const core = kn.core && r < 0.45 ? smoothstep(0.3, 0.14, r * (1 + 0.3 * n2(X / 6, Y / 6))) : 0;
        knotDark += kn.dark * (0.38 * eye + 0.18 * Math.exp(-r * r * 0.5) + 1.9 * core);
        // concentric rings inside the eye
        if (r < 1.6) {
          knotRing += kn.dark * smoothstep(1.6, 0.9, r) * Math.sin(r * 16 + 2 * n3(X / 25, Y / 25));
        }
      }

      // --- wavy ripple: fibres wiggle along their length ---
      const wyr = wy + wRipple * (1.5 * n3(X / 13, wy / 7) + 1.1 * n1(X / 5, wy / 4));

      // --- broad tone bands running along the board ---
      let d = 0.2 * n1(X / 1500, wy / 70)
        + 0.16 * n3(X / 900, wy / 40)
        + 0.34 * n2(X / 700, wy / 24)
        + 0.28 * n4(X / 380, wy / 10);

      // --- figure: soft dark growth lines ---
      const ring = (wy / 21 + 1.4 * n4(X / 700, wy / 90)) % 1;
      const rr = ring < 0 ? ring + 1 : ring;
      d -= 0.16 * Math.exp(-((rr - 0.5) * (rr - 0.5)) / 0.01);

      // --- fibres: thin horizontal streaks, broken up along their length ---
      d += wFiber * (0.36 * n1(X / 45, wyr / 2.6) + 0.26 * n2(X / 110, wyr / 5));
      d += wFiberFine * 0.3 * n3(X / 20, wyr / 1.5);

      // --- pores: short dark dashes ---
      const pore = n4(X / 16, wyr / 1.3);
      d -= wPore * 0.45 * smoothstep(0.42, 0.8, pore);

      // --- knots ---
      d -= knotDark;
      d += knotRing * 0.2;

      // --- plank seams: sharp tone step + thin dark joint ---
      for (let si = 0; si < SEAMS.length; si++) {
        const ds = Y - SEAMS[si][0] - seamWobble[si][px];
        if (ds > 400 || ds < -400) continue;
        d -= Math.sign(ds) * SEAMS[si][1] * Math.exp(-Math.abs(ds) / 80);
        if (ds < 8 && ds > -8) d -= SEAMS[si][2] * Math.exp(-(ds * ds) / 5);
      }

      // dark lines on a lighter ground: soften the bright side
      if (d > 0) d = 0.3 * Math.tanh(d / 0.3);

      // --- light (spotlight + vignette, from the photo) ---
      const lp = px / LIGHT_STEP;
      const li0 = lp | 0;
      const light = lightRow[li0] + (lightRow[li0 + 1] - lightRow[li0]) * (lp - li0);
      const lum = light * Math.exp(d + DETAIL_BIAS);
      const li = lum < 0 ? 0 : lum > 255 ? 255 : lum | 0;

      out[p] = lut[li * 3];
      out[p + 1] = lut[li * 3 + 1];
      out[p + 2] = lut[li * 3 + 2];
      out[p + 3] = 255;
      p += 4;
    }
  }
  return out;
}
