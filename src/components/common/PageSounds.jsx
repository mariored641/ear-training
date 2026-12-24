import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { leavePage } from '../../utils/pageSounds';

/** Ends the sounds of a screen when the student leaves it. A layout effect, so it runs before the new screen starts its own. */
export default function PageSounds() {
  const { pathname } = useLocation();
  const shown = useRef(pathname);
  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    leavePage();
  }, [pathname]);
  return null;
}
