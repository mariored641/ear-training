/**
 * Builds the home-page walnut desk on a <canvas>, splitting the pixel work
 * across a few Web Workers so the page stays responsive.
 *
 * The canvas is kept at module level: leaving the home page and coming back
 * reuses it instantly. It is redrawn only when the viewport changes a lot
 * (rotation, big window resize).
 */
import { renderWalnutDesk } from './walnutDesk.js';

const MAX_PIXELS = 2_600_000; // ~1920×1350 — plenty for a blurred-edge backdrop
const MAX_DPR = 2;

let current = null; // { canvas, width, height }
let pending = null; // { width, height, promise }

export function targetSize(cssW, cssH, dpr = 1) {
  const d = Math.min(MAX_DPR, Math.max(1, dpr || 1));
  let w = Math.max(1, Math.round(cssW * d));
  let h = Math.max(1, Math.round(cssH * d));
  if (w * h > MAX_PIXELS) {
    const f = Math.sqrt(MAX_PIXELS / (w * h));
    w = Math.round(w * f);
    h = Math.round(h * f);
  }
  return { width: w, height: h };
}

/** True when a canvas of size a is still good for size b (no visible blur / big reframing). */
export function closeEnough(a, b) {
  if (!a || !b) return false;
  const rw = b.width / a.width;
  const rh = b.height / a.height;
  const aspect = (b.width / b.height) / (a.width / a.height);
  return rw <= 1.15 && rh <= 1.15 && aspect > 0.88 && aspect < 1.14;
}

function renderInWorkers(width, height) {
  const workerCount = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  const rowsPer = Math.ceil(height / workerCount);
  const image = new ImageData(width, height);
  const jobs = [];
  for (let i = 0; i < workerCount; i++) {
    const rowStart = i * rowsPer;
    const rowEnd = Math.min(height, rowStart + rowsPer);
    if (rowStart >= rowEnd) break;
    jobs.push(new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./walnutDesk.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        image.data.set(e.data.pixels, e.data.rowStart * width * 4);
        worker.terminate();
        resolve();
      };
      worker.onerror = (err) => {
        worker.terminate();
        reject(err);
      };
      worker.postMessage({ id: i, width, height, rowStart, rowEnd });
    }));
  }
  return Promise.all(jobs).then(() => image);
}

// Fallback without workers: render in small strips between frames.
function renderOnMainThread(width, height) {
  const image = new ImageData(width, height);
  const STRIP = 48;
  return new Promise((resolve) => {
    let row = 0;
    const step = () => {
      const end = Math.min(height, row + STRIP);
      image.data.set(renderWalnutDesk(width, height, { rowStart: row, rowEnd: end }), row * width * 4);
      row = end;
      if (row < height) setTimeout(step, 0);
      else resolve(image);
    };
    step();
  });
}

/**
 * Returns a canvas with the desk for a viewport of cssW×cssH CSS px.
 * Resolves immediately (same canvas) when the cached one still fits.
 */
export function getWalnutDeskCanvas(cssW, cssH, dpr) {
  const size = targetSize(cssW, cssH, dpr);
  if (current && closeEnough(current, size)) return Promise.resolve(current.canvas);
  if (pending && closeEnough(pending, size)) return pending.promise;

  const render = typeof Worker !== 'undefined' ? renderInWorkers : renderOnMainThread;
  const promise = render(size.width, size.height)
    .catch(() => renderOnMainThread(size.width, size.height))
    .then((image) => {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      canvas.className = 'home-wood-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.getContext('2d').putImageData(image, 0, 0);
      current = { canvas, ...size };
      if (pending && pending.promise === promise) pending = null;
      return canvas;
    });
  pending = { ...size, promise };
  return promise;
}

/** The cached canvas, if one was already drawn (for an instant first frame). */
export function getCachedWalnutDeskCanvas() {
  return current ? current.canvas : null;
}
