import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { TrackViewer } from '../TrackViewer';
import type { TrackViewerConfig, TrackViewerData } from '../TrackViewer';

/**
 * Tracks shifted along the axis with Ctrl/Cmd-drag, and reversed from their menu, when the
 * viewer allows it
 */

describe('TrackViewer track placement', () => {
  let container: HTMLDivElement;
  let viewer: TrackViewer | null;

  // Tracks are 30 px high, stacked from the top; the domain is 0-100 across the chart, whose
  // width follows the labels. In jsdom, pointer positions in the chart are the client positions.
  const data = (): TrackViewerData => ({
    tracks: [{ id: 'one', label: 'Track one', extent: [0, 100] }, { id: 'two', label: 'Track two' }],
    annotations: [
      { id: 'a1', trackId: 'one', type: 'box', classes: [], label: 'Gene A', start: 10, end: 20 },
      { id: 'a2', trackId: 'one', type: 'arrow', classes: [], label: 'Gene B', start: 30, end: 40, direction: 'right' },
      { id: 'b1', trackId: 'two', type: 'arrow', classes: [], label: 'Gene C', start: 60, end: 70, direction: 'left' }
    ]
  });

  const create = (config: Partial<TrackViewerConfig> = {}) => {
    viewer = new TrackViewer({
      container,
      width: 800,
      margin: { top: 0, right: 0, bottom: 20, left: 60 },
      domain: [0, 100],
      zoomExtent: [1, 100],
      ...config
    });
    viewer.setData(data());
    return viewer;
  };

  const boxX = (id: string) => Number(container.querySelector(`[id="${id}"] rect:not(.annotation-backdrop)`)!.getAttribute('x'));
  // Where a box is drawn, in units of the domain
  const boxAt = (id: string) => boxX(id) / unit();
  const unit = () => {
    const { width, margin } = viewer!.getConfig();
    return (width - margin.left - margin.right) / 100;
  };
  const arrowPath = (id: string) => container.querySelector(`[id="${id}"] path:not(.annotation-backdrop)`)!.getAttribute('d');
  const label = (id: string) => container.querySelector<SVGGElement>(`[id="${id}-label"]`)!;

  // d3 listens for the moves and release of a drag on the window of the press
  const mouse = (type: string, clientX: number, clientY: number, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...init });
    Object.defineProperty(event, 'view', { value: window });
    return event;
  };
  const dragBox = async (id: string, dx: number, init: MouseEventInit) => {
    container.querySelector(`[id="${id}"] rect:not(.annotation-backdrop)`)!.dispatchEvent(mouse('mousedown', 100, 15, init));
    window.dispatchEvent(mouse('mousemove', 100 + dx / 2, 15, init));
    window.dispatchEvent(mouse('mousemove', 100 + dx, 15, init));
    window.dispatchEvent(mouse('mouseup', 100 + dx, 15, init));
    await new Promise(resolve => setTimeout(resolve, 0));
  };

  const menu = () => document.querySelector('.track-viewer-context-menu') as HTMLElement;
  const menuLabels = () => Array.from(menu().querySelectorAll<HTMLElement>('.track-viewer-menu-item'))
    .map(item => item.querySelector('span:not(.menu-checkbox):not(.menu-submenu-arrow)')!.textContent);
  const findItem = (label: string) => Array.from(menu().querySelectorAll<HTMLElement>('.track-viewer-menu-item'))
    .find(item => item.querySelector('span:not(.menu-checkbox):not(.menu-submenu-arrow)')?.textContent === label)!;
  const rightClick = (y: number) => container.querySelector('svg')!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: y }));

  beforeEach(() => {
    global.ResizeObserver = vi.fn().mockImplementation(() => ({
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    viewer = null;
  });

  afterEach(() => {
    viewer?.destroy();
    container.remove();
  });

  test.each([['Cmd', { metaKey: true }], ['Ctrl', { ctrlKey: true }]])('shifts a track with %s-drag', async (_key, modifier) => {
    const onTrackPlacementsChange = vi.fn();
    create({ shiftTracks: true, onTrackPlacementsChange });
    expect(boxAt('a1')).toBeCloseTo(10);

    await dragBox('a1', 10 * unit(), modifier);

    // Dragged 10 units at this zoom; the other track and the view stay
    expect(boxAt('a1')).toBeCloseTo(20);
    expect(viewer!.getCurrentDomain()).toEqual([0, 100]);
    expect(onTrackPlacementsChange).toHaveBeenCalledTimes(1);
    expect(onTrackPlacementsChange).toHaveBeenCalledWith({ one: { offset: 10 } });
    expect(label('one').classList.contains('shifted')).toBe(true);
    expect(label('two').classList.contains('shifted')).toBe(false);
  });

  test('pans with a plain drag, and with Cmd-drag when tracks cannot be shifted', async () => {
    const onTrackPlacementsChange = vi.fn();
    create({ onTrackPlacementsChange });
    await dragBox('a1', 10 * unit(), { metaKey: true });
    expect(onTrackPlacementsChange).not.toHaveBeenCalled();
    expect(viewer!.getTrackPlacements()).toEqual({});

    viewer!.destroy();
    create({ shiftTracks: true, onTrackPlacementsChange });
    await dragBox('a1', 10 * unit(), {});
    expect(onTrackPlacementsChange).not.toHaveBeenCalled();
    expect(boxAt('a1')).toBeCloseTo(10);
  });

  test('reverses a track from its menu, in its extent, turning its arrows around', () => {
    const onTrackPlacementsChange = vi.fn();
    create({ reverseTracks: true, onTrackPlacementsChange });
    const margin = viewer!.getConfig().margin.left;

    rightClick(15);
    expect(menuLabels()).toContain('Reverse direction');
    expect(menuLabels()).not.toContain('Reset shift');
    findItem('Reverse direction').click();

    // 10-20 in 0-100 is drawn at 80-90
    expect(boxAt('a1')).toBeCloseTo(80);
    expect(onTrackPlacementsChange).toHaveBeenCalledWith({ one: { reversed: true } });
    expect(label('one').classList.contains('reversed')).toBe(true);
    // Its label gets an icon after it, which takes room in the label column
    expect(label('one').querySelector('.track-reversed-icon title')!.textContent).toBe('Reversed');
    expect(label('one').querySelector('.track-label')!.getAttribute('x')).toBe('-24');
    expect(label('two').querySelector('.track-reversed-icon')).toBeNull();
    expect(viewer!.getConfig().margin.left).toBe(margin + 14);
    // Gene B, 30-40 to the right, is drawn as Gene C is: 60-70 to the left
    expect(arrowPath('a2')).toBe(arrowPath('b1'));

    rightClick(15);
    findItem('Reverse direction').click();
    expect(boxAt('a1')).toBeCloseTo(10);
    expect(onTrackPlacementsChange).toHaveBeenLastCalledWith({});
    expect(label('one').querySelector('.track-reversed-icon')).toBeNull();
    expect(label('one').querySelector('.track-label')!.getAttribute('x')).toBe('-10');
    expect(viewer!.getConfig().margin.left).toBe(margin);
  });

  test('offers neither without the options', () => {
    create();
    viewer!.setTrackPlacements({ one: { offset: 10 } });
    rightClick(15);
    expect(menuLabels()).not.toContain('Reverse direction');
    expect(menuLabels()).not.toContain('Reset shift');
  });

  test('starts from given placements, mirroring before shifting, and resets them', () => {
    const onTrackPlacementsChange = vi.fn();
    create({ shiftTracks: true, reverseTracks: true, trackPlacements: { one: { offset: -5, reversed: true } }, onTrackPlacementsChange });
    // 10-20 mirrored to 80-90, then shifted to 75-85
    expect(boxAt('a1')).toBeCloseTo(75);

    rightClick(15);
    findItem('Reset shift').click();
    expect(boxAt('a1')).toBeCloseTo(80);
    expect(onTrackPlacementsChange).toHaveBeenLastCalledWith({ one: { reversed: true } });

    (document.querySelector('.track-viewer-menu-button') as HTMLElement).click();
    findItem('Reset track shifts and directions').click();
    expect(boxAt('a1')).toBeCloseTo(10);
    expect(onTrackPlacementsChange).toHaveBeenLastCalledWith({});
  });

  test('mirrors a track without an extent of its own in the extent of its content', () => {
    create();
    const right = arrowPath('a2');
    viewer!.setTrackPlacements({ two: { reversed: true } });
    // Its only gene spans its content, so it stays at 60-70, pointing right like Gene B
    viewer!.setTrackPlacements({ one: { offset: 30 }, two: { reversed: true } });
    expect(arrowPath('b1')).toBe(arrowPath('a2'));
    expect(arrowPath('a2')).not.toBe(right);
  });

  test('changes the domain while showing the same range', () => {
    create();
    viewer!.zoomTo(40, 60, 0);
    viewer!.setDomain([-100, 100]);
    const [start, end] = viewer!.getCurrentDomain();
    expect(start).toBeCloseTo(40);
    expect(end).toBeCloseTo(60);
  });
});
