/**
 * Home-page walnut desk as a static SVG — drawn by the browser itself, in the
 * same frame as the rest of the page (no image download, no JavaScript work).
 *
 * Built from the old photo (desk-walnut.png, removed):
 *  - LIGHT_GRID: the photo's blurred brightness on a 33×19 grid. Drawn as
 *    horizontal gradients per grid row, blended row-to-row with a fade mask
 *    (= smooth bilinear light: warm spot top-left, dark corners).
 *  - KNOTS: the photo's knots, at the same spots.
 *  - COLOR_RAMP: the photo's brightness → walnut colour curve, applied as a
 *    feComponentTransfer table.
 * The grain is SVG filter noise (feTurbulence): wide tone bands + thin fibres,
 * bent by a slow warp and a small ripple, multiplied into the light.
 *
 * viewBox = the photo's 2816×1536, `xMidYMid slice` = background-size: cover.
 */

const W = 2816;
const H = 1536;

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

// brightness (mean of R,G,B) → colour, measured from the photo
const COLOR_RAMP = [
  [0, 10, 3, 1], [16, 30, 15, 6], [32, 53, 29, 14], [48, 74, 44, 25],
  [64, 96, 58, 36], [80, 117, 73, 49], [96, 136, 89, 62], [112, 155, 104, 75],
  [128, 173, 120, 90], [144, 190, 137, 105], [160, 206, 153, 120],
  [176, 221, 170, 136], [192, 234, 187, 153], [208, 246, 204, 170],
  [224, 254, 220, 186], [255, 255, 236, 206],
];

// The same desk in maple: even the dark corners stay a warm amber.
const MAPLE_RAMP = [
  [0, 146, 92, 44], [16, 184, 130, 74], [48, 212, 163, 104], [96, 230, 190, 135],
  [144, 241, 211, 163], [192, 248, 224, 182], [255, 253, 236, 204],
];

// x, y, half-width, half-height, darkness 0-1, has a dark core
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

// The detail multiplies the light by ~0.8 (so it can also brighten a
// little); pores darken a bit more. The colour table undoes that average gain.
const DETAIL_MID = 0.8;
const DETAIL_GAIN = 0.76;

const r1 = (v) => Math.round(v * 10) / 10;

// Drawn past the edges so the grain's displacement never pulls in emptiness.
const BLEED = 120;

function rampAt(ramp, l) {
  let k = 0;
  while (k < ramp.length - 2 && l > ramp[k + 1][0]) k++;
  const [l0, ...c0] = ramp[k];
  const [l1, ...c1] = ramp[k + 1];
  const t = Math.min(1, Math.max(0, (l - l0) / (l1 - l0)));
  return c0.map((c, i) => c + (c1[i] - c) * t);
}

function colorTables(ramp) {
  const n = 33;
  const ch = [[], [], []];
  for (let i = 0; i < n; i++) {
    const l = Math.min(255, (i / (n - 1)) * 255 / DETAIL_GAIN);
    rampAt(ramp, l).forEach((v, c) => ch[c].push((v / 255).toFixed(3)));
  }
  return ch.map((t) => t.join(' '));
}

function lightLayer() {
  const rows = LIGHT_GRID.length;
  const cols = LIGHT_GRID[0].length;
  const defs = [];
  const shapes = [];
  LIGHT_GRID.forEach((row, j) => {
    const stops = row
      .map((v, i) => `<stop offset="${(i / (cols - 1)).toFixed(4)}" stop-color="rgb(${v},${v},${v})"/>`)
      .join('');
    defs.push(`<linearGradient id="wd-r${j}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0">${stops}</linearGradient>`);
  });
  const step = H / (rows - 1);
  for (let j = 0; j < rows - 1; j++) {
    const y0 = r1(j * step);
    const y1 = r1((j + 1) * step);
    // base row j (starts a little early, under the previous fade, so no seams)
    const top = j === 0 ? -BLEED : r1(y0 - 3);
    shapes.push(`<rect x="${-BLEED}" y="${top}" width="${W + 2 * BLEED}" height="${r1(y1 - top)}" fill="url(#wd-r${j})"/>`);
    // row j+1 faded in from top to bottom → linear blend between the rows
    shapes.push(`<rect x="${-BLEED}" y="${y0}" width="${W + 2 * BLEED}" height="${r1(y1 - y0)}" fill="url(#wd-r${j + 1})" mask="url(#wd-fade)"/>`);
  }
  shapes.push(`<rect x="${-BLEED}" y="${H - 3}" width="${W + 2 * BLEED}" height="${BLEED + 3}" fill="url(#wd-r${rows - 1})"/>`);
  defs.push(
    '<linearGradient id="wd-fade-g" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient>',
    '<mask id="wd-fade" mask-type="alpha" style="mask-type:alpha" maskContentUnits="objectBoundingBox">'
    + '<rect width="1" height="1" fill="url(#wd-fade-g)"/></mask>',
  );
  return { defs: defs.join(''), shapes: shapes.join('') };
}

function knotLayer() {
  const defs = [];
  const shapes = [];
  KNOTS.forEach(([x, y, rx, ry, dark, core], k) => {
    const a = (v) => Math.min(1, v * dark).toFixed(3);
    const stops = core
      ? `<stop offset="0" stop-opacity="${a(0.95)}"/><stop offset="0.2" stop-opacity="${a(0.9)}"/>`
        + `<stop offset="0.32" stop-opacity="${a(0.6)}"/><stop offset="0.65" stop-opacity="${a(0.42)}"/>`
        + `<stop offset="1" stop-opacity="0"/>`
      : `<stop offset="0" stop-opacity="${a(0.45)}"/><stop offset="0.5" stop-opacity="${a(0.3)}"/><stop offset="1" stop-opacity="0"/>`;
    defs.push(`<radialGradient id="wd-k${k}">${stops.replace(/<stop /g, '<stop stop-color="#000" ')}</radialGradient>`);
    const grow = Math.max(1.3, 14 / ry); // pin knots: still visible on small screens
    shapes.push(`<ellipse cx="${x}" cy="${y}" rx="${r1(rx * grow)}" ry="${r1(ry * grow)}" fill="url(#wd-k${k})"/>`);
    if (ry >= 14) {
      // growth rings in the knot + grain lines bending around it
      const sw = r1(Math.max(2.5, ry * 0.11));
      [0.45, 0.7, 0.95].forEach((f) => {
        shapes.push(`<ellipse cx="${x}" cy="${y}" rx="${r1(rx * f)}" ry="${r1(ry * f)}" fill="none" stroke="#000" stroke-opacity="${a(0.3)}" stroke-width="${sw}"/>`);
      });
      [0.55, 0.9, 1.35, 1.9].forEach((f, i) => {
        const o = a(0.34 - i * 0.06);
        for (const s of [-1, 1]) {
          const yy = r1(y + s * ry * f);
          const bulge = r1(y + s * ry * (f + 1.4 / (1 + i)));
          shapes.push(`<path d="M${r1(x - rx * 3.4)} ${yy}Q${x} ${bulge} ${r1(x + rx * 3.4)} ${yy}" fill="none" stroke="#000" stroke-opacity="${o}" stroke-width="${sw}"/>`);
        }
      });
    }
  });
  return { defs: defs.join(''), shapes: shapes.join('') };
}

function grainFilter(ramp) {
  const [tr, tg, tb] = colorTables(ramp);
  // gray = R of a noise; alpha forced to 1
  const gray = (input, out) =>
    `<feColorMatrix in="${input}" type="matrix" values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1" result="${out}"/>`;
  // displacement source: R = 0.5 (no sideways move), G = noise
  const yOnly = (input, out) =>
    `<feColorMatrix in="${input}" type="matrix" values="0 0 0 0 0.5 0 1 0 0 0 0 0 0 0 0 0 0 0 0 1" result="${out}"/>`;
  return `<filter id="wd-wood" filterUnits="userSpaceOnUse" x="${-BLEED}" y="${-BLEED}" width="${W + 2 * BLEED}" height="${H + 2 * BLEED}" color-interpolation-filters="sRGB">`
    // slow waviness of the whole grain + small ripple of the fibres
    + `<feTurbulence type="fractalNoise" baseFrequency="0.0013 0.0034" numOctaves="2" seed="11" result="wn"/>`
    + yOnly('wn', 'warp')
    + `<feTurbulence type="fractalNoise" baseFrequency="0.03 0.07" numOctaves="1" seed="5" result="rn"/>`
    + yOnly('rn', 'ripple')
    // wide tone bands along the boards
    + `<feTurbulence type="fractalNoise" baseFrequency="0.0007 0.03" numOctaves="3" seed="2" result="bn"/>`
    + gray('bn', 'bg')
    + `<feDisplacementMap in="bg" in2="warp" scale="80" xChannelSelector="R" yChannelSelector="G" result="bands"/>`
    // thin fibres and pores
    + `<feTurbulence type="fractalNoise" baseFrequency="0.011 0.26" numOctaves="3" seed="8" result="fn"/>`
    + gray('fn', 'fg')
    + `<feDisplacementMap in="fg" in2="warp" scale="80" xChannelSelector="R" yChannelSelector="G" result="fw"/>`
    + `<feDisplacementMap in="fw" in2="ripple" scale="5" xChannelSelector="R" yChannelSelector="G" result="fibres"/>`
    // detail = mix of the two, contrast-stretched around DETAIL_MID
    + `<feComposite in="bands" in2="fibres" operator="arithmetic" k1="0" k2="0.45" k3="0.55" k4="0" result="mix"/>`
    + `<feComponentTransfer in="mix" result="tone">`
    + ['R', 'G', 'B'].map((c) => `<feFunc${c} type="linear" slope="__S__" intercept="${'__I__'}"/>`).join('')
    + `</feComponentTransfer>`
    // pores: short dark dashes along the fibres
    + `<feTurbulence type="fractalNoise" baseFrequency="0.05 0.5" numOctaves="1" seed="21" result="pn"/>`
    + gray('pn', 'pg')
    + `<feDisplacementMap in="pg" in2="warp" scale="80" xChannelSelector="R" yChannelSelector="G" result="pw"/>`
    + `<feComponentTransfer in="pw" result="pores">`
    + ['R', 'G', 'B'].map((c) => `<feFunc${c} type="table" tableValues="1 1 1 1 1 0.93 0.7 0.5 0.4"/>`).join('')
    + `</feComponentTransfer>`
    + `<feBlend in="tone" in2="pores" mode="multiply" result="detail"/>`
    // light × detail, then brightness → walnut colour
    + `<feBlend in="SourceGraphic" in2="detail" mode="multiply" result="lit"/>`
    + `<feComponentTransfer in="lit">`
    + `<feFuncR type="table" tableValues="${tr}"/><feFuncG type="table" tableValues="${tg}"/><feFuncB type="table" tableValues="${tb}"/>`
    + `</feComponentTransfer>`
    + `</filter>`;
}

export function buildWalnutDeskSvg(contrast = 1.7, ramp = COLOR_RAMP) {
  const light = lightLayer();
  const knots = knotLayer();
  const filter = grainFilter(ramp)
    .replace(/__S__/g, String(contrast))
    .replace(/__I__/g, (DETAIL_MID - 0.5 * contrast).toFixed(3));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true" focusable="false">`
    + `<defs>${light.defs}${knots.defs}${filter}</defs>`
    + `<g filter="url(#wd-wood)">`
    + light.shapes
    + `<rect x="0" y="764" width="${W}" height="3" fill="#000" fill-opacity="0.18"/>`
    + knots.shapes
    + `</g></svg>`;
}

export const WALNUT_DESK_SVG = buildWalnutDeskSvg();
export const buildMapleDeskSvg = () => buildWalnutDeskSvg(1.15, MAPLE_RAMP);
