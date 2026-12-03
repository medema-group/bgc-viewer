import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { TrackViewer, orderTracks } from '../TrackViewer';
import type { AnnotationData, TrackViewerData } from '../TrackViewer';

/**
 * Tests of what can be done to single tracks: their menu, label modes and order
 */

const ids = (tracks: { id: string }[]) => tracks.map(track => track.id);

describe('orderTracks', () => {
  const tracks = ['a', 'b', 'c', 'd'].map(id => ({ id }));

  test('keeps the given order without an order', () => {
    expect(ids(orderTracks(tracks, []))).toEqual(['a', 'b', 'c', 'd']);
  });

  test('puts the tracks in the order', () => {
    expect(ids(orderTracks(tracks, ['d', 'c', 'b', 'a']))).toEqual(['d', 'c', 'b', 'a']);
  });

  test('places tracks the order leaves out after the track before them', () => {
    // b follows a, and a, without a track before it, goes first
    expect(ids(orderTracks(tracks, ['d', 'c', 'a']))).toEqual(['d', 'c', 'a', 'b']);
    expect(ids(orderTracks(tracks, ['d', 'b']))).toEqual(['a', 'd', 'b', 'c']);
  });

  test('ignores ids of tracks that are not there', () => {
    // c and d follow b, the track before them
    expect(ids(orderTracks(tracks, ['x', 'b', 'a', 'y']))).toEqual(['b', 'c', 'd', 'a']);
  });
});

describe('TrackViewer tracks', () => {
  let container: HTMLDivElement;
  let viewer: TrackViewer | null;

  // Tracks are 30 px high, stacked from the top of the chart; in jsdom, pointer positions in
  // the chart are the client positions
  const data = (): TrackViewerData => ({
    tracks: [{ id: 'one', label: 'Track one' }, { id: 'two', label: 'Track two' }, { id: 'three', label: 'Track three' }],
    annotations: [
      { id: 'a1', trackId: 'one', type: 'box', classes: [], label: 'Gene A', showLabel: 'auto', start: 10, end: 20 },
      { id: 'a2', trackId: 'one', type: 'box', classes: [], label: 'Gene B', showLabel: 'never', start: 30, end: 40 },
      { id: 'b1', trackId: 'two', type: 'box', classes: [], label: 'Gene C', start: 10, end: 20 }
    ] as AnnotationData[]
  });

  const menu = () => document.querySelector('.track-viewer-context-menu') as HTMLElement;
  const menuTexts = () => Array.from(menu().querySelectorAll<HTMLElement>('.track-viewer-menu-header, .track-viewer-menu-item'))
    .map(item => item.classList.contains('track-viewer-menu-header')
      ? `# ${item.textContent}`
      : item.querySelector('span:not(.menu-checkbox):not(.menu-submenu-arrow)')!.textContent);
  const findItem = (label: string) => Array.from(menu().querySelectorAll<HTMLElement>('.track-viewer-menu-item'))
    .find(item => item.querySelector('span:not(.menu-checkbox):not(.menu-submenu-arrow)')?.textContent === label)!;
  const rightClick = (y: number) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: y });
    container.querySelector('svg')!.dispatchEvent(event);
    return event;
  };
  const labelMode = (annotationId: string) =>
    container.querySelector(`.annotation-label-group[data-annotation-id="${annotationId}"] .annotation-label`)?.getAttribute('data-show-label');
  const trackY = (id: string) => container.querySelector(`.track[id="${id}"]`)!.getAttribute('transform');
  const labelGroup = (id: string) => container.querySelector<SVGGElement>(`[id="${id}-label"]`)!;
  // d3 listens for the moves and release of a drag on the window of the press
  const mouse = (type: string, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, 'view', { value: window });
    return event;
  };
  // After a drag, d3 swallows clicks until the next task, so a drag isn't a click as well
  const drag = async (id: string, fromY: number, toY: number) => {
    labelGroup(id).dispatchEvent(mouse('mousedown', fromY));
    window.dispatchEvent(mouse('mousemove', (fromY + toY) / 2));
    window.dispatchEvent(mouse('mousemove', toY));
    window.dispatchEvent(mouse('mouseup', toY));
    await new Promise(resolve => setTimeout(resolve, 0));
  };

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

  describe('menu', () => {
    test('opens for the right clicked track', () => {
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 } });
      viewer.setData(data());

      const event = rightClick(45);
      expect(event.defaultPrevented).toBe(true);
      expect(menu().style.display).toBe('block');
      expect(menuTexts().slice(0, 2)).toEqual(['# Track two', 'Annotation labels']);
      expect(menuTexts()).not.toContain('Move up');
    });

    test('leaves the browser menu below the tracks', () => {
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 } });
      viewer.setData(data());
      expect(rightClick(95).defaultPrevented).toBe(false);
      expect(menu().style.display).toBe('none');
    });

    test('closes when pressing elsewhere', () => {
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 } });
      viewer.setData(data());
      rightClick(15);
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(menu().style.display).toBe('none');
    });

    test('adds the caller\'s items', () => {
      const action = vi.fn();
      viewer = new TrackViewer({
        container,
        width: 800,
        margin: { top: 0, right: 0, bottom: 20, left: 60 },
        trackMenuItems: track => [{ label: `Inspect ${track.id}`, action }]
      });
      viewer.setData(data());
      rightClick(75);
      findItem('Inspect three').click();
      expect(action).toHaveBeenCalledOnce();
      expect(menu().style.display).toBe('none');
    });

    test('is not in the options menu, which has no all-labels toggle anymore', () => {
      viewer = new TrackViewer({ container, width: 800 });
      viewer.setData(data());
      (document.querySelector('.track-viewer-menu-button') as HTMLElement).click();
      expect(menuTexts()).not.toContain('Show all annotation labels');
      expect(menuTexts()).not.toContain('Reset track order');
    });
  });

  describe('label modes', () => {
    test('follow the annotations by default, and a track\'s chosen mode after', () => {
      const onTrackLabelModesChange = vi.fn();
      viewer = new TrackViewer({
        container,
        width: 800,
        margin: { top: 0, right: 0, bottom: 20, left: 60 },
        onTrackLabelModesChange
      });
      viewer.setData(data());
      expect(labelMode('a1')).toBe('auto');
      expect(labelMode('a2')).toBeUndefined();
      expect(labelMode('b1')).toBe('hover');

      rightClick(15);
      expect(findItem('Default (auto)')).toBeDefined();
      findItem('Always').click();

      expect(labelMode('a1')).toBe('always');
      // Annotations without a label to show keep it hidden
      expect(labelMode('a2')).toBeUndefined();
      expect(labelMode('b1')).toBe('hover');
      expect(onTrackLabelModesChange).toHaveBeenLastCalledWith({ one: 'always' });

      rightClick(15);
      findItem('Hide').click();
      expect(labelMode('a1')).toBeUndefined();

      rightClick(15);
      findItem('Default (auto)').click();
      expect(labelMode('a1')).toBe('auto');
      expect(onTrackLabelModesChange).toHaveBeenLastCalledWith({});
    });

    test('can be given, and last across new data', () => {
      viewer = new TrackViewer({ container, width: 800, trackLabelModes: { two: 'always' } });
      viewer.setData(data());
      expect(labelMode('b1')).toBe('always');
      viewer.setData(data());
      expect(labelMode('b1')).toBe('always');
    });
  });

  describe('order', () => {
    test('changes by dragging a track by its label', async () => {
      const onTrackOrderChange = vi.fn();
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 }, onTrackOrderChange });
      viewer.setData(data());

      // From the first track to below the middle of the second
      await drag('one', 15, 50);
      expect(viewer.getTrackOrder()).toEqual(['two', 'one', 'three']);
      expect(trackY('two')).toBe('translate(0, 0)');
      expect(trackY('one')).toBe('translate(0, 30)');
      expect(onTrackOrderChange).toHaveBeenLastCalledWith(['two', 'one', 'three']);
      // The annotation labels moved along
      expect(container.querySelector('.annotation-label-group[data-annotation-id="a1"]')!.getAttribute('transform'))
        .toBe('translate(0, 30)');
    });

    test('changes by dragging a track to the top or bottom, past the middle of the track there', async () => {
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 } });
      viewer.setData(data());

      // Beyond the bottom: the track stops at the edge, where its middle is that of the last track
      await drag('one', 15, 130);
      expect(viewer.getTrackOrder()).toEqual(['two', 'three', 'one']);
      await drag('one', 75, -40);
      expect(viewer.getTrackOrder()).toEqual(['one', 'two', 'three']);
      await drag('two', 45, 95);
      expect(viewer.getTrackOrder()).toEqual(['one', 'three', 'two']);
    });

    test('keeps the order when a track is dropped near where it was', async () => {
      viewer = new TrackViewer({ container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 } });
      viewer.setData(data());
      await drag('two', 45, 55);
      expect(viewer.getTrackOrder()).toEqual(['one', 'two', 'three']);
      expect(trackY('two')).toBe('translate(0, 30)');
    });

    test('stays when a label is moved less than the drag threshold, which is a click', async () => {
      const onTrackLabelClick = vi.fn();
      const onTrackOrderChange = vi.fn();
      viewer = new TrackViewer({
        container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 }, onTrackOrderChange, onTrackLabelClick
      });
      viewer.setData(data());
      await drag('one', 15, 17);
      expect(viewer.getTrackOrder()).toEqual(['one', 'two', 'three']);
      expect(onTrackOrderChange).not.toHaveBeenCalled();
      labelGroup('one').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(onTrackLabelClick).toHaveBeenCalledOnce();
    });

    test('changes by moving a track, also with the keyboard', () => {
      viewer = new TrackViewer({
        container, width: 800, margin: { top: 0, right: 0, bottom: 20, left: 60 }, onTrackLabelClick: () => {}
      });
      viewer.setData(data());
      viewer.moveTrack('three', -1);
      expect(viewer.getTrackOrder()).toEqual(['one', 'three', 'two']);
      viewer.moveTrack('two', 1);
      expect(viewer.getTrackOrder()).toEqual(['one', 'three', 'two']);

      labelGroup('one').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
      expect(viewer.getTrackOrder()).toEqual(['three', 'one', 'two']);
    });

    test('lasts across new data, with new tracks after the track before them', () => {
      viewer = new TrackViewer({ container, width: 800, trackOrder: ['three', 'one'] });
      viewer.setData(data());
      expect(viewer.getTrackOrder()).toEqual(['three', 'one', 'two']);

      viewer.setData({ ...data(), tracks: [{ id: 'zero', label: 'Track zero' }, ...data().tracks] });
      expect(viewer.getTrackOrder()).toEqual(['zero', 'three', 'one', 'two']);
    });

    test('keeps the place of tracks that are gone for when they return', () => {
      const onTrackOrderChange = vi.fn();
      viewer = new TrackViewer({ container, width: 800, onTrackOrderChange });
      viewer.setData(data());
      viewer.moveTrack('three', -1);
      expect(viewer.getTrackOrder()).toEqual(['one', 'three', 'two']);

      // Without the first track, the others are moved; the first keeps its place
      viewer.setData({ ...data(), tracks: data().tracks.slice(1) });
      viewer.moveTrack('two', -1);
      expect(onTrackOrderChange).toHaveBeenLastCalledWith(['one', 'two', 'three']);
      viewer.setData(data());
      expect(viewer.getTrackOrder()).toEqual(['one', 'two', 'three']);
    });

    test('can be reset from the options menu', () => {
      const onTrackOrderChange = vi.fn();
      viewer = new TrackViewer({ container, width: 800, trackOrder: ['three', 'two', 'one'], onTrackOrderChange });
      viewer.setData(data());
      (document.querySelector('.track-viewer-menu-button') as HTMLElement).click();
      findItem('Reset track order').click();
      expect(viewer.getTrackOrder()).toEqual(['one', 'two', 'three']);
      expect(onTrackOrderChange).toHaveBeenLastCalledWith([]);
    });
  });
});
