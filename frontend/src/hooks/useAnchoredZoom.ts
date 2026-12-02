import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The default zoom range and the size of one button step. */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.25;

/**
 * How strongly one pixel of wheel travel changes the zoom. Exponential, so a mouse notch
 * (about 100 px) and many small trackpad-pinch events feel the same at every zoom level.
 */
const WHEEL_SENSITIVITY = 0.002;

export interface AnchoredZoom {
  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

interface AnchoredZoomOptions {
  min?: number;
  max?: number;
  /**
   * Zoom on Ctrl/⌘ + wheel, anchored under the pointer. Browsers report a trackpad pinch as
   * Ctrl + wheel, so this also gives pinch zoom. A plain wheel still scrolls.
   */
  wheel?: boolean;
}

/**
 * Zoom for a scaled surface inside a scroll container, kept anchored on what the reader was
 * looking at: the viewport centre for the buttons, the pointer for the wheel. A CSS scale grows
 * from the top-left corner, so without a correction the viewport lands somewhere else entirely
 * on a tall plan; the scroll offset is moved on purpose, in a layout effect, before the new
 * scale paints.
 */
export function useAnchoredZoom(
  scrollRef: RefObject<HTMLElement | null>,
  { min = ZOOM_MIN, max = ZOOM_MAX, wheel = false }: AnchoredZoomOptions = {},
): AnchoredZoom {
  const [zoom, setZoom] = useState(1);
  // The zoom the next anchor is measured against. Updated eagerly so several wheel events in
  // one frame chain off each other instead of all starting from the last rendered zoom.
  const zoomRef = useRef(1);
  // A layout-space point and the viewport offset it must return to after the zoom paints.
  const anchor = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);

  const applyZoom = useCallback(
    (requested: number, offset?: { x: number; y: number }) => {
      const next = Math.min(max, Math.max(min, requested));
      const current = zoomRef.current;
      if (next === current) return;
      const el = scrollRef.current;
      if (el) {
        const offsetX = offset?.x ?? el.clientWidth / 2;
        const offsetY = offset?.y ?? el.clientHeight / 2;
        // A pending anchor means the scroll offset has not caught up with `current` yet, so use
        // the offset that anchor will set instead of the stale one on the element.
        const pending = anchor.current;
        const scrollLeft = pending ? pending.x * current - pending.offsetX : el.scrollLeft;
        const scrollTop = pending ? pending.y * current - pending.offsetY : el.scrollTop;
        anchor.current = {
          x: (scrollLeft + offsetX) / current,
          y: (scrollTop + offsetY) / current,
          offsetX,
          offsetY,
        };
      }
      zoomRef.current = next;
      setZoom(next);
    },
    [scrollRef, min, max],
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const point = anchor.current;
    anchor.current = null;
    if (!el || !point) return;
    el.scrollLeft = point.x * zoom - point.offsetX;
    el.scrollTop = point.y * zoom - point.offsetY;
  }, [scrollRef, zoom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!wheel || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      // Non-passive on purpose: without preventDefault the browser zooms the whole page.
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      applyZoom(zoomRef.current * Math.exp(-e.deltaY * WHEEL_SENSITIVITY), {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [scrollRef, wheel, applyZoom]);

  return {
    zoom,
    zoomIn: () => applyZoom(zoom + ZOOM_STEP),
    zoomOut: () => applyZoom(zoom - ZOOM_STEP),
    reset: () => applyZoom(1),
    canZoomIn: zoom < max,
    canZoomOut: zoom > min,
  };
}
