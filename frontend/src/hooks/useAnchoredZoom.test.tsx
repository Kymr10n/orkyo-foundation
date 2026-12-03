import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAnchoredZoom, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './useAnchoredZoom';

/** A scroller 400×300 scrolled to (200, 100): its centre sits at layout point (400, 250) at 1×. */
function scroller() {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 400 });
  Object.defineProperty(el, 'clientHeight', { value: 300 });
  el.scrollLeft = 200;
  el.scrollTop = 100;
  return el;
}

describe('useAnchoredZoom', () => {
  it('steps within the limits and says when a limit is reached', () => {
    const ref = { current: scroller() };
    const { result } = renderHook(() => useAnchoredZoom(ref));
    const stepsToMax = Math.round((ZOOM_MAX - 1) / ZOOM_STEP);
    const stepsToMin = Math.round((1 - ZOOM_MIN) / ZOOM_STEP);

    expect(result.current.zoom).toBe(1);
    for (let i = 0; i < stepsToMax; i++) act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(ZOOM_MAX);
    expect(result.current.canZoomIn).toBe(false);
    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(ZOOM_MAX);

    for (let i = 0; i < stepsToMax + stepsToMin; i++) act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(ZOOM_MIN);
    expect(result.current.canZoomOut).toBe(false);
    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(ZOOM_MIN);

    act(() => result.current.reset());
    expect(result.current.zoom).toBe(1);
  });

  it('keeps the point at the middle of the viewport in the middle', () => {
    const el = scroller();
    const ref = { current: el };
    const { result } = renderHook(() => useAnchoredZoom(ref));

    act(() => result.current.zoomIn());

    expect(result.current.zoom).toBe(1.25);
    // Layout point (400, 250) scaled to 1.25× is (500, 312.5); centred in 400×300.
    expect(el.scrollLeft).toBe(300);
    expect(el.scrollTop).toBe(162.5);
  });

  it('honours a custom range', () => {
    const ref = { current: scroller() };
    const { result } = renderHook(() => useAnchoredZoom(ref, { min: 1, max: 1.5 }));

    expect(result.current.canZoomOut).toBe(false);
    act(() => result.current.zoomOut());
    expect(result.current.zoom).toBe(1);

    act(() => result.current.zoomIn());
    act(() => result.current.zoomIn());
    act(() => result.current.zoomIn());
    expect(result.current.zoom).toBe(1.5);
    expect(result.current.canZoomIn).toBe(false);
  });

  describe('wheel', () => {
    /** Wheel travel that multiplies the zoom by `factor`. */
    const deltaFor = (factor: number) => -Math.log(factor) / 0.002;
    /** happy-dom's WheelEvent drops the modifier and pointer fields, so they are set directly. */
    const wheelEvent = ({ deltaY = 0, ...fields }: { deltaY?: number; ctrlKey?: boolean; metaKey?: boolean; clientX?: number; clientY?: number }) => {
      const event = new WheelEvent('wheel', { cancelable: true, deltaY });
      for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
      return event;
    };
    const wheel = (el: HTMLElement, init: Parameters<typeof wheelEvent>[0]) => {
      const event = wheelEvent(init);
      act(() => {
        el.dispatchEvent(event);
      });
      return event;
    };

    it('zooms on Ctrl + wheel and keeps the point under the pointer still', () => {
      const el = scroller();
      const { result } = renderHook(() => useAnchoredZoom({ current: el }, { wheel: true }));

      const event = wheel(el, { ctrlKey: true, deltaY: deltaFor(2), clientX: 100, clientY: 50 });

      expect(event.defaultPrevented).toBe(true);
      expect(result.current.zoom).toBe(2);
      // Under the pointer at 1×: layout point (300, 150). At 2× it is (600, 300), still at (100, 50).
      expect(el.scrollLeft).toBe(500);
      expect(el.scrollTop).toBe(250);
    });

    it('chains wheel events that arrive before a repaint', () => {
      const el = scroller();
      const { result } = renderHook(() => useAnchoredZoom({ current: el }, { wheel: true }));

      act(() => {
        el.dispatchEvent(wheelEvent({ metaKey: true, deltaY: deltaFor(Math.SQRT2), clientX: 100, clientY: 50 }));
        el.dispatchEvent(wheelEvent({ metaKey: true, deltaY: deltaFor(Math.SQRT2), clientX: 0, clientY: 0 }));
      });

      expect(result.current.zoom).toBeCloseTo(2);
      // After the first event, the viewport's top-left sits at layout point (300 - 100/√2, 150 - 50/√2).
      expect(el.scrollLeft).toBeCloseTo((300 - 100 / Math.SQRT2) * 2);
      expect(el.scrollTop).toBeCloseTo((150 - 50 / Math.SQRT2) * 2);
    });

    it('leaves a plain wheel to scroll', () => {
      const el = scroller();
      const { result } = renderHook(() => useAnchoredZoom({ current: el }, { wheel: true }));

      const event = wheel(el, { deltaY: 100 });

      expect(event.defaultPrevented).toBe(false);
      expect(result.current.zoom).toBe(1);
    });

    it('attaches to a surface that mounts after the hook', () => {
      // A plan that loads, a dialog that opens: the ref is null on the first render.
      const ref: { current: HTMLElement | null } = { current: null };
      const { result, rerender } = renderHook(() => useAnchoredZoom(ref, { wheel: true }));
      const el = scroller();
      ref.current = el;
      rerender();

      const event = wheel(el, { ctrlKey: true, deltaY: deltaFor(2), clientX: 100, clientY: 50 });

      expect(event.defaultPrevented).toBe(true);
      expect(result.current.zoom).toBe(2);
    });

    it('ignores the wheel unless asked to', () => {
      const el = scroller();
      const { result } = renderHook(() => useAnchoredZoom({ current: el }));

      const event = wheel(el, { ctrlKey: true, deltaY: deltaFor(2) });

      expect(event.defaultPrevented).toBe(false);
      expect(result.current.zoom).toBe(1);
    });
  });

  describe('pan', () => {
    const pointer = (el: HTMLElement, type: string, init: { button?: number; clientX?: number; clientY?: number }) => {
      const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, ...init });
      act(() => {
        el.dispatchEvent(event);
      });
      return event;
    };
    const contextMenu = (el: HTMLElement) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      act(() => {
        el.dispatchEvent(event);
      });
      return event;
    };

    it('moves the view under a right-button drag and swallows the context menu that follows', () => {
      const el = scroller();
      renderHook(() => useAnchoredZoom({ current: el }, { pan: true }));

      pointer(el, 'pointerdown', { button: 2, clientX: 100, clientY: 100 });
      pointer(el, 'pointermove', { button: 2, clientX: 70, clientY: 120 });
      expect(el.scrollLeft).toBe(230);
      expect(el.scrollTop).toBe(80);
      pointer(el, 'pointerup', { button: 2, clientX: 70, clientY: 120 });

      expect(contextMenu(el).defaultPrevented).toBe(true);
      // The next right click is an ordinary click again.
      expect(contextMenu(el).defaultPrevented).toBe(false);
    });

    it('treats a right click without travel as a click', () => {
      const el = scroller();
      renderHook(() => useAnchoredZoom({ current: el }, { pan: true }));

      pointer(el, 'pointerdown', { button: 2, clientX: 100, clientY: 100 });
      pointer(el, 'pointermove', { button: 2, clientX: 102, clientY: 101 });
      pointer(el, 'pointerup', { button: 2, clientX: 102, clientY: 101 });

      expect(el.scrollLeft).toBe(200);
      expect(contextMenu(el).defaultPrevented).toBe(false);
    });

    it('leaves the left button to the surface', () => {
      const el = scroller();
      renderHook(() => useAnchoredZoom({ current: el }, { pan: true }));

      const down = pointer(el, 'pointerdown', { button: 0, clientX: 100, clientY: 100 });
      pointer(el, 'pointermove', { button: 0, clientX: 50, clientY: 50 });

      expect(down.defaultPrevented).toBe(false);
      expect(el.scrollLeft).toBe(200);
    });

    it('does not pan unless asked to', () => {
      const el = scroller();
      renderHook(() => useAnchoredZoom({ current: el }));

      pointer(el, 'pointerdown', { button: 2, clientX: 100, clientY: 100 });
      pointer(el, 'pointermove', { button: 2, clientX: 50, clientY: 50 });

      expect(el.scrollLeft).toBe(200);
    });
  });
});
