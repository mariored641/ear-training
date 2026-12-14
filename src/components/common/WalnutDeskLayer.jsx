import React from 'react';
import { WALNUT_DESK_SVG } from './walnutDeskSvg';

// A CSS background (data URI), not inline SVG: the browser paints the
// filtered SVG once and reuses it. Inline, its filters re-ran on every
// animation frame of the home page.
const style = {
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(WALNUT_DESK_SVG)}")`,
};

/**
 * Home-page backdrop: the walnut desk as a static SVG (see walnutDeskSvg.js).
 * No file to download and no script work at runtime — it is in the page
 * code and painted in the same frame as the rest of the home page.
 */
export default function WalnutDeskLayer() {
  return <div className="home-wood-layer" aria-hidden="true" style={style} />;
}
