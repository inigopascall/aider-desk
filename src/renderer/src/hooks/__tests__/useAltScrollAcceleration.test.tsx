import { renderHook, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useAltScrollAcceleration } from '../useAltScrollAcceleration';

describe('useAltScrollAcceleration', () => {
  const createContainer = () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    return element;
  };

  const wheel = (element: HTMLElement, options: WheelEventInit = {}) => {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ...options,
    });
    act(() => {
      element.dispatchEvent(event);
    });
    return event;
  };

  const dispatch = (target: EventTarget, event: Event) => {
    act(() => {
      target.dispatchEvent(event);
    });
  };

  it('tracks Alt key state and resets it on blur', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { result, unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    dispatch(window, new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    expect(result.current).toBe(true);

    dispatch(window, new KeyboardEvent('keyup', { key: 'Alt' }));
    expect(result.current).toBe(false);

    dispatch(window, new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    dispatch(window, new Event('blur'));
    expect(result.current).toBe(false);

    unmount();
    container.remove();
  });

  it('clears a stuck Alt on the next key event without it', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { result, unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    dispatch(window, new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    expect(result.current).toBe(true);
    dispatch(window, new KeyboardEvent('keydown', { key: 'a' }));
    expect(result.current).toBe(false);

    unmount();
    container.remove();
  });

  it('sees Alt even when the focused element stops the key events', () => {
    const container = createContainer();
    const input = document.createElement('input');
    container.appendChild(input);
    input.addEventListener('keydown', (event) => event.stopPropagation());
    input.addEventListener('keyup', (event) => event.stopPropagation());
    const containerRef = { current: container };
    const { result, unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    dispatch(input, new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true }));
    expect(result.current).toBe(true);
    dispatch(input, new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
    expect(result.current).toBe(false);

    unmount();
    container.remove();
  });

  it('takes Alt from wheel and mouse-move events when its key press was missed', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { result, unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    wheel(container, { altKey: true, deltaY: 100 });
    expect(result.current).toBe(true);

    dispatch(container, new MouseEvent('mousemove', { bubbles: true }));
    expect(result.current).toBe(false);

    dispatch(container, new MouseEvent('mousemove', { bubbles: true, altKey: true }));
    expect(result.current).toBe(true);

    wheel(container, { deltaY: 100 });
    expect(result.current).toBe(false);

    unmount();
    container.remove();
  });

  it('accelerates Alt+wheel pixel scrolling', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    const event = wheel(container, {
      altKey: true,
      deltaY: 100,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    });
    expect(container.scrollTop).toBe(400);
    expect(event.defaultPrevented).toBe(true);

    unmount();
    container.remove();
  });

  it('leaves ordinary wheel events untouched', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    const event = wheel(container, { deltaY: 100 });
    expect(container.scrollTop).toBe(0);
    expect(event.defaultPrevented).toBe(false);

    unmount();
    container.remove();
  });

  it('converts line and page delta modes', () => {
    const container = createContainer();
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 400,
    });
    const containerRef = { current: container };
    const { unmount } = renderHook(() => useAltScrollAcceleration(containerRef));

    wheel(container, {
      altKey: true,
      deltaY: 2,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
    });
    expect(container.scrollTop).toBe(128);

    wheel(container, {
      altKey: true,
      deltaY: 1,
      deltaMode: WheelEvent.DOM_DELTA_PAGE,
    });
    expect(container.scrollTop).toBe(1728);

    unmount();
    container.remove();
  });

  it('cleans up its listeners on unmount', () => {
    const container = createContainer();
    const containerRef = { current: container };
    const { result, unmount } = renderHook(() => useAltScrollAcceleration(containerRef));
    unmount();

    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, altKey: true, deltaY: 100 });
    container.dispatchEvent(event);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }));
    expect(container.scrollTop).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    expect(result.current).toBe(false);

    container.remove();
  });
});
