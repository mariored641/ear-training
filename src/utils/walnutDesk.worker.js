// Renders one horizontal strip of the procedural walnut desk off the main thread.
import { renderWalnutDesk } from './walnutDesk.js';

self.onmessage = (e) => {
  const { id, width, height, rowStart, rowEnd } = e.data;
  const pixels = renderWalnutDesk(width, height, { rowStart, rowEnd });
  self.postMessage({ id, rowStart, rowEnd, pixels }, [pixels.buffer]);
};
