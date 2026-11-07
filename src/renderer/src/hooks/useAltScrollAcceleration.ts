import { useEffect, useState } from 'react';

import type { RefObject } from 'react';

const LINE_HEIGHT_PX = 16;

/**
 * Speeds up wheel scrolling of the container while Alt is held, and reports whether Alt is held so the caller can colour
 * its scrollbar. The reported state is re-read from every key, wheel and mouse-move event rather than from Alt's own
 * presses alone: a press made before the window had focus, or a release swallowed by the menu bar, would otherwise leave
 * the colour out of step with the speed-up.
 */
export const useAltScrollAcceleration = (containerRef: RefObject<HTMLElement | null>, factor = 4): boolean => {
  const [altHeld, setAltHeld] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      setAltHeld(event.key === 'Alt' || event.altKey);
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      setAltHeld(event.key === 'Alt' ? false : event.altKey);
    };
    const handleBlur = () => setAltHeld(false);

    // Capture phase, so an element that stops a key event's propagation cannot hide it.
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return undefined;
    }

    const handleWheel = (event: WheelEvent) => {
      setAltHeld(event.altKey);
      if (!event.altKey || event.deltaY === 0) {
        return;
      }

      let delta = event.deltaY;
      if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        delta *= LINE_HEIGHT_PX;
      } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        delta *= element.clientHeight;
      }

      event.preventDefault();
      element.scrollTop += delta * factor;
    };
    const handleMouseMove = (event: MouseEvent) => {
      setAltHeld(event.altKey);
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    element.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => {
      element.removeEventListener('wheel', handleWheel);
      element.removeEventListener('mousemove', handleMouseMove);
    };
  }, [containerRef, factor]);

  return altHeld;
};
