import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { TrackViewer } from '../TrackViewer';

/**
 * The wheel zooms only with Ctrl or Cmd held (or in a trackpad pinch, which comes with
 * ctrlKey set); without them it is left to the page, to scroll it.
 */

describe('TrackViewer wheel zoom', () => {
  let container: HTMLDivElement;
  let viewer: TrackViewer;

  const wheel = (init: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 500, clientY: 50, ...init });
    container.querySelector('svg')!.dispatchEvent(event);
    return event;
  };
  const shownLength = () => {
    const [start, end] = viewer.getCurrentDomain();
    return end - start;
  };

  beforeEach(() => {
    global.ResizeObserver = vi.fn().mockImplementation(() => ({
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    }));
    container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { configurable: true, get: () => 1000 });
    document.body.appendChild(container);

    viewer = new TrackViewer({ container, domain: [0, 100], zoomExtent: [1, 100] });
    viewer.setData({
      tracks: [{ id: 'genes', label: 'Genes' }],
      annotations: [{ id: 'gene', trackId: 'genes', type: 'arrow', classes: [], label: '', start: 0, end: 100 }]
    });
  });

  afterEach(() => {
    viewer.destroy();
    container.remove();
  });

  test('leaves a plain wheel to the page', () => {
    const event = wheel({ deltaY: -100 });
    expect(event.defaultPrevented).toBe(false);
    expect(shownLength()).toBeCloseTo(100);
  });

  test.each([['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]])('zooms with %s held', (_key, modifier) => {
    const event = wheel({ deltaY: -100, ...modifier });
    expect(event.defaultPrevented).toBe(true);
    expect(shownLength()).toBeLessThan(100);
  });

  test('zooms a mouse wheel notch with Ctrl by a small step', () => {
    wheel({ deltaY: -100, ctrlKey: true });
    // 2^0.25 times, not the 4 times of d3's default for Ctrl
    expect(shownLength()).toBeCloseTo(100 / 2 ** 0.25);
  });
});
