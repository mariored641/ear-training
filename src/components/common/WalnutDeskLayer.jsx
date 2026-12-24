import React from 'react';
import { WALNUT_DESK_SVG, buildMapleDeskSvg } from './walnutDeskSvg';
import { useTheme } from '../../theme';

// A CSS background (data URI), not inline SVG: the browser paints the
// filtered SVG once and reuses it. Inline, its filters re-ran on every
// animation frame of the home page.
const asStyle = (svg) => ({ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` });
const styles = { dark: asStyle(WALNUT_DESK_SVG) };

/**
 * Home-page backdrop: the desk as a static SVG (see walnutDeskSvg.js), walnut or maple by theme.
 * No file to download and no script work at runtime — it is in the page
 * code and painted in the same frame as the rest of the home page.
 */
export default function WalnutDeskLayer() {
  const theme = useTheme();
  if (!styles[theme]) styles[theme] = asStyle(buildMapleDeskSvg());
  return <div className="home-wood-layer" aria-hidden="true" style={styles[theme]} />;
}
