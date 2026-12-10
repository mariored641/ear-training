import React, { useEffect, useRef, useState } from 'react';
import { getCachedWalnutDeskCanvas, getWalnutDeskCanvas } from '../../utils/walnutDeskCanvas';

/**
 * Home-page backdrop: the walnut desk, drawn in code (see utils/walnutDesk.js).
 * A fixed layer behind everything; fades in once the canvas is ready.
 * Until then the body shows a CSS gradient with the same light.
 */
export default function WalnutDeskLayer() {
  const hostRef = useRef(null);
  const [ready, setReady] = useState(() => !!getCachedWalnutDeskCanvas());

  useEffect(() => {
    let alive = true;
    let timer = 0;

    const mount = (canvas) => {
      const host = hostRef.current;
      if (!alive || !host) return;
      if (canvas.parentNode !== host) host.replaceChildren(canvas);
      setReady(true);
    };

    const update = () => {
      getWalnutDeskCanvas(window.innerWidth, window.innerHeight, window.devicePixelRatio)
        .then(mount)
        .catch(() => {}); // keep the CSS gradient
    };

    const cached = getCachedWalnutDeskCanvas();
    if (cached) mount(cached);
    update();

    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(update, 400);
    };
    window.addEventListener('resize', onResize);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className={`home-wood-layer${ready ? ' is-ready' : ''}`}
      aria-hidden="true"
    />
  );
}
