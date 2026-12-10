import * as d3 from 'd3';
import type { Selection, EnterElement } from 'd3-selection';
import type { ScaleLinear } from 'd3-scale';
import type { ZoomBehavior, ZoomTransform, D3ZoomEvent } from 'd3-zoom';
import { initTrackViewerContextMenu } from './TrackViewerContextMenu';
import type { MenuItem, ContextMenuController } from './TrackViewerContextMenu';

export type { MenuItem };

export type TrackData = {
  id: string;
  label: string;
  height?: number; // Optional per-track height, falls back to config.trackHeight
  // The span the track is mirrored in when reversed; by default that of its annotations and primitives
  extent?: [number, number];
}

// Where a track is placed along the axis: shifted by an offset, and mirrored within its extent
// when reversed. The offset is applied after the mirroring.
export type TrackPlacement = { offset?: number; reversed?: boolean };

export type AnnotationType = 'arrow' | 'box' | 'circle' | 'triangle' | 'pin';

export type AnnotationData = {
  id: string;
  trackId: string;
  type: AnnotationType;
  classes: string[];
  label: string;
  labelPosition?: 'above' | 'center';
  showLabel?: 'hover' | 'always' | 'never' | 'auto'; // 'auto': always if it doesn't overlap other labels, else hover
  start: number;
  end: number;
  fy?: number; // Fractional y position of the annotation, default is 0.5
               // (anchor is center for boxes/arrows or focal position for markers)
  heightFraction?: number; // Fraction of track height
  heightInset?: number; // Pixels taken off the height, half above and half below, e.g. to show an annotation beneath
  direction?: 'left' | 'right';
  fill?: string;
  stroke?: string;
  opacity?: number;
  corner_radius?: number;
  tooltip?: string; // Optional custom tooltip content
  zoomOnDoubleClick?: boolean; // Zoom to the annotation when double clicked, default true for boxes and arrows
  data?: any; // Optional reference to original data object
}

// How a track shows the labels of its annotations: 'never' hides them, 'hover' shows them on
// hover, 'auto' always where they don't overlap other labels and on hover otherwise
export type TrackLabelMode = 'never' | 'hover' | 'auto' | 'always';

const TRACK_LABEL_MODES: Array<{ mode: TrackLabelMode; label: string }> = [
  { mode: 'never', label: 'Hide' },
  { mode: 'hover', label: 'On hover' },
  { mode: 'auto', label: 'Auto' },
  { mode: 'always', label: 'Always' }
];

/**
 * The tracks in an order of track ids. The tracks it does not name keep their place after
 * the track before them in their own order, or go first.
 */
export function orderTracks<T extends { id: string }>(tracks: T[], order: string[]): T[] {
  if (order.length === 0) return tracks;
  const rank = new Map(order.map((id, index) => [id, index]));
  const result = tracks
    .filter(track => rank.has(track.id))
    .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  tracks.forEach((track, index) => {
    if (rank.has(track.id)) return;
    // The track before it is placed already, being earlier in the tracks' own order
    result.splice(index === 0 ? 0 : result.indexOf(tracks[index - 1]) + 1, 0, track);
  });
  return result;
}

export type DrawingPrimitiveType = 'horizontal-line' | 'background';

export type DrawingPrimitive = {
  id: string;
  trackId: string;
  type: DrawingPrimitiveType;
  class: string;
  start?: number;
  end?: number;
  fy?: number; // Fractional vertical position (0 to 1)
  stroke?: string;
  fill?: string;
  opacity?: number;
}

export type TrackViewerData = {
  tracks: TrackData[];
  annotations: AnnotationData[];
  primitives?: DrawingPrimitive[];
}

export interface TrackViewerConfig {
  container: string | HTMLElement;
  width?: number;
  height?: number;
  margin?: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  trackHeight?: number;
  domain?: [number, number];
  zoomExtent?: [number, number];
  showTrackLabels?: boolean;
  // Hide the tracks that have no annotations in the visible part of the domain; they come back
  // when zooming or panning to a part where they do. Drawing primitives don't count as content.
  hideEmptyTracks?: boolean;
  onAnnotationClick?: (annotation: AnnotationData, track: TrackData) => void;
  onAnnotationHover?: (annotation: AnnotationData, track: TrackData, event: MouseEvent) => void;
  onBackgroundClick?: () => void;
  onDomainChange?: (domain: [number, number]) => void;
  onHideEmptyTracksChange?: (hideEmptyTracks: boolean) => void; // Called when the context menu toggles it
  // Called when a track label is clicked, or activated with Enter or Space; without it, labels are plain text
  onTrackLabelClick?: (track: TrackData) => void;
  // Extra items shown at the top of the options menu, read each time the menu opens
  menuItems?: () => MenuItem[];
  // Extra items shown at the bottom of a track's menu, which opens when it is right clicked
  trackMenuItems?: (track: TrackData) => MenuItem[];
  // The order of the tracks by id, as dragged before; see orderTracks() for tracks it leaves out
  trackOrder?: string[];
  // Called when the tracks are reordered, with the order of all ids the order knows
  onTrackOrderChange?: (order: string[]) => void;
  // Label modes chosen for tracks by id; other tracks show labels as their annotations ask
  trackLabelModes?: Record<string, TrackLabelMode>;
  onTrackLabelModesChange?: (modes: Record<string, TrackLabelMode>) => void;
  // Ctrl/Cmd-dragging a track shifts it along the axis, e.g. to line it up with the others
  shiftTracks?: boolean;
  // A track's menu reverses its direction, mirroring it within its extent
  reverseTracks?: boolean;
  // Placements of tracks by id, as shifted and reversed before
  trackPlacements?: Record<string, TrackPlacement>;
  // Called when a track is shifted or reversed, with the placements of all tracks that have one
  onTrackPlacementsChange?: (placements: Record<string, TrackPlacement>) => void;
}


export class TrackViewer {
  private config: Required<TrackViewerConfig>;
  private svg!: Selection<SVGSVGElement, unknown, null, undefined>;
  private chart!: Selection<SVGGElement, unknown, null, undefined>;
  private clippedChart!: Selection<SVGGElement, unknown, null, undefined>;
  private xAxisGroup!: Selection<SVGGElement, unknown, null, undefined>;
  private tooltip!: Selection<HTMLDivElement, unknown, null, undefined>;
  private x!: ScaleLinear<number, number>;
  private currentTransform: ZoomTransform;
  private zoom!: ZoomBehavior<SVGSVGElement, unknown>;
  private data: TrackViewerData = { tracks: [], annotations: [], primitives: [] };
  private trackGroups!: Selection<SVGGElement, TrackData, SVGGElement, unknown>;
  private clipId!: string;
  private originalLeftMargin: number; // Store original left margin
  private isResponsiveWidth: boolean; // Track if width should be responsive
  private containerElement!: HTMLElement; // Store reference to container
  private resizeHandler?: () => void; // Store resize handler for cleanup
  private resizeObserver?: ResizeObserver; // Store ResizeObserver for cleanup
  private static readonly LABEL_PADDING = 24; // Padding for labels that extend above tracks
  private static readonly MAX_WHEEL_ZOOM_STEP = 0.25; // Largest zoom of one wheel event, as a power of 2 (2^0.25 ≈ 1.19 times)
  private static readonly ZOOM_TO_ANNOTATION_FILL = 0.75; // Fraction of the view an annotation zoomed to takes up, the rest is split as margin on both sides
  private contextMenuController?: ContextMenuController;
  private showTrackLabels: boolean;
  private hideEmptyTracks: boolean;
  // The tracks as given, before they are put in the user's order
  private sourceTracks: TrackData[] = [];
  // Track ids in the order the user dragged them in, including tracks no longer shown; empty
  // for the given order
  private trackOrder: string[];
  // The label modes the user chose per track, overriding those of its annotations
  private trackLabelModes: Map<string, TrackLabelMode>;
  // Where tracks are shifted to and whether they are reversed, of the tracks that are
  private trackPlacements: Map<string, TrackPlacement>;
  // The extents tracks are mirrored in, worked out when needed; cleared as the data changes
  private trackExtents = new Map<string, [number, number]>();
  // A track being shifted along the axis with Ctrl/Cmd-drag
  private trackShift: { id: string; startX: number; startOffset: number; moved: boolean } | null = null;
  // A track being dragged by its label to another place
  private trackDrag: {
    id: string;
    startY: number;
    startTop: number;
    shown: TrackData[];
    // The middles of the other shown tracks where they were when the drag started
    middles: number[];
    index: number;
    active: boolean;
  } | null = null;
  private static readonly REVERSED_ICON_SIZE = 10; // Width and height of the mark after a reversed track's label
  private static readonly REVERSED_ICON_GAP = 4; // Room between a reversed track's label and its mark
  private static readonly TRACK_DRAG_THRESHOLD = 4; // Pixels a label moves before it is dragged
  private static readonly HANDLE_HOVER_FILL = 'rgba(0, 0, 0, 0.04)';
  private static readonly HANDLE_DRAG_FILL = 'rgba(25, 118, 210, 0.12)';
  // Vertical position of each shown track; hidden tracks are left out
  private trackYPositions = new Map<string, number>();
  // The ids of the shown tracks when the layout was last applied, to skip unchanged layouts
  private trackLayoutKey: string | null = null;
  private labelGroups!: Selection<SVGGElement, TrackData, SVGGElement, unknown>;
  // Whether track labels can be clicked, which they can when a handler is given
  private trackLabelsClickable: boolean;
  // The track whose label is marked as selected, if any
  private selectedTrackId: string | null = null;
  private isDragging: boolean = false;
  private lastAnnotationClick: { id: string; time: number } | null = null;
  private lastAnnotationDoubleClickTime: number = -Infinity;
  private static readonly DOUBLE_CLICK_INTERVAL = 500; // Max ms between the clicks of a double click
  // The domain range a running zoom transition goes to, and when it ends; null when none runs
  private zoomTarget: { domain: [number, number]; endTime: number } | null = null;

  constructor(config: TrackViewerConfig) {
    // Check if width was explicitly provided
    this.isResponsiveWidth = config.width === undefined;
    
    // Get container element early to calculate responsive width
    const containerElement = typeof config.container === 'string' 
      ? document.querySelector(config.container)
      : config.container;

    if (!containerElement) {
      throw new Error('Container element not found');
    }
    this.containerElement = containerElement as HTMLElement;

    // Calculate responsive width if not explicitly set
    const calculatedWidth = this.isResponsiveWidth 
      ? this.calculateResponsiveWidth()
      : (config.width || 800);

    // Determine default left margin based on showTrackLabels setting
    const defaultLeftMargin = (config.showTrackLabels !== false) ? 60 : 10;
    const margin = config.margin || { top: 20, right: 10, bottom: 20, left: defaultLeftMargin };

    // Set default configuration
    this.config = {
      container: config.container,
      width: calculatedWidth,
      height: config.height || 300,
      margin: margin,
      trackHeight: config.trackHeight || 30,
      domain: config.domain || [0, 100],
      zoomExtent: config.zoomExtent || [0.5, 20],
      showTrackLabels: config.showTrackLabels !== undefined ? config.showTrackLabels : true,
      hideEmptyTracks: config.hideEmptyTracks ?? false,
      onAnnotationClick: config.onAnnotationClick || (() => {}),
      onAnnotationHover: config.onAnnotationHover || (() => {}),
      onBackgroundClick: config.onBackgroundClick || (() => {}),
      onDomainChange: config.onDomainChange || (() => {}),
      onHideEmptyTracksChange: config.onHideEmptyTracksChange || (() => {}),
      onTrackLabelClick: config.onTrackLabelClick || (() => {}),
      menuItems: config.menuItems || (() => []),
      trackMenuItems: config.trackMenuItems || (() => []),
      trackOrder: config.trackOrder || [],
      onTrackOrderChange: config.onTrackOrderChange || (() => {}),
      trackLabelModes: config.trackLabelModes || {},
      onTrackLabelModesChange: config.onTrackLabelModesChange || (() => {}),
      shiftTracks: config.shiftTracks ?? false,
      reverseTracks: config.reverseTracks ?? false,
      trackPlacements: config.trackPlacements || {},
      onTrackPlacementsChange: config.onTrackPlacementsChange || (() => {})
    };
    this.trackOrder = [...this.config.trackOrder];
    this.trackLabelModes = new Map(Object.entries(this.config.trackLabelModes));
    this.trackPlacements = TrackViewer.placementMap(this.config.trackPlacements);

    // Store the original left margin as minimum
    this.originalLeftMargin = this.config.margin.left;

    // Initialize showTrackLabels from config
    this.showTrackLabels = this.config.showTrackLabels;
    this.hideEmptyTracks = this.config.hideEmptyTracks;
    this.trackLabelsClickable = config.onTrackLabelClick !== undefined;

    // If track labels are hidden from the start, use minimal margin
    if (!this.showTrackLabels) {
      this.config.margin.left = this.originalLeftMargin;
    }

    this.currentTransform = d3.zoomIdentity;
    this.initialize();
    
    // Set up automatic resize handling for responsive width
    if (this.isResponsiveWidth) {
      this.setupAutoResize();
    }
  }

  private calculateResponsiveWidth(): number {
    // Calculate width based on container, leaving some margin
    const containerWidth = this.containerElement.clientWidth || 800;
    return Math.max(600, containerWidth - 40); // 20px margin on each side, minimum 600px
  }

  private setupAutoResize(): void {
    let resizeTimeout: NodeJS.Timeout;
    
    // Use ResizeObserver to watch for container size changes
    // This handles both window resizes AND container resizes (e.g., from draggable dividers)
    this.resizeObserver = new ResizeObserver((entries) => {
      // Throttle resize events to avoid excessive recalculation
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        this.resize();
      }, 100);
    });
    
    // Observe the container element
    this.resizeObserver.observe(this.containerElement);
  }

  private initialize(): void {
    // Get container element
    const containerElement = typeof this.config.container === 'string' 
      ? document.querySelector(this.config.container)
      : this.config.container;

    if (!containerElement) {
      throw new Error('Container element not found');
    }

    // Create tooltip
    const body = document.body || document.documentElement;
    this.tooltip = d3.select(body)
      .append('div')
      .attr('class', 'track-viewer-tooltip')
      .style('position', 'absolute')
      .style('background', 'white')
      .style('border', '1px solid #ccc')
      .style('padding', '4px 8px')
      .style('pointer-events', 'none')
      .style('display', 'none')
      .style('z-index', '1000');

    // Create SVG
    this.svg = d3.select(containerElement)
      .append('svg')
      .attr('width', this.config.width)
      .attr('height', this.config.height);

    // Create chart group
    this.chart = this.svg
      .append('g')
      .attr('transform', `translate(${this.config.margin.left},${this.config.margin.top})`);

    // Create clipping path to prevent annotations from overlapping labels
    const chartWidth = this.config.width - this.config.margin.left - this.config.margin.right;
    this.clipId = `clip-${Math.random().toString(36).substring(2, 11)}`;
    
    this.svg
      .append('defs')
      .append('clipPath')
      .attr('id', this.clipId)
      .append('rect')
      .attr('x', 0)
      .attr('y', -TrackViewer.LABEL_PADDING) // Add padding above for labels
      .attr('width', chartWidth)
      .attr('height', '100%'); // Will be updated when height changes

    // Create x-axis group (unclipped, so axis labels can extend)
    this.xAxisGroup = this.chart
      .append('g')
      .attr('class', 'x-axis');

    // Create clipped container for track content
    this.clippedChart = this.chart
      .append('g')
      .attr('clip-path', `url(#${this.clipId})`);

    // Initialize x scale
    this.x = d3.scaleLinear()
      .domain(this.config.domain)
      .range([0, this.config.width - this.config.margin.left - this.config.margin.right]);

    // Initialize zoom behavior
    this.initializeZoom();

    // Create context menu UI (delegated to separate module)
    this.createContextMenu();

    // Right clicking a track, or its label, opens the track's menu
    this.svg.on('contextmenu', (event: MouseEvent) => {
      const track = this.trackAt(d3.pointer(event, this.chart.node())[1]);
      if (!track) return;
      event.preventDefault();
      this.hideTooltip();
      this.openTrackMenu(track, event.clientX, event.clientY);
    });
  }

  // The shown track at a vertical position in the chart, if any
  private trackAt(y: number): TrackData | undefined {
    return this.data.tracks.find(track => {
      const top = this.trackYPositions.get(track.id);
      return top !== undefined && y >= top && y < top + this.getTrackHeight(track);
    });
  }
  private initializeZoom(): void {
    const chartWidth = this.config.width - this.config.margin.left - this.config.margin.right;
    const chartHeight = this.config.height - this.config.margin.top - this.config.margin.bottom;

    this.zoom = (d3.zoom() as ZoomBehavior<SVGSVGElement, unknown>)
      .scaleExtent(this.config.zoomExtent)
      .translateExtent([[0, 0], [chartWidth, chartHeight]])
      .extent([[0, 0], [chartWidth, chartHeight]])
      // Without some tolerance, the slightest mouse movement turns a click into a pan,
      // and d3 then suppresses the click event
      .clickDistance(4)
      .filter((event: any) => {
        // Track when dragging starts (mousedown without wheel)
        if (event.type === 'mousedown' && event.button === 0) {
          this.isDragging = true;
        }
        // Reset dragging flag on mouseup
        if (event.type === 'mouseup') {
          this.isDragging = false;
        }
        // Skip d3's double-click zoom when an annotation was just double clicked
        if (event.type === 'dblclick' && Date.now() - this.lastAnnotationDoubleClickTime < TrackViewer.DOUBLE_CLICK_INTERVAL) {
          return false;
        }
        // The wheel zooms only with Ctrl or Cmd held, so it scrolls the page otherwise. A
        // trackpad pinch comes as a wheel event with ctrlKey set, so it zooms too.
        if (event.type === 'wheel') {
          return event.ctrlKey || event.metaKey;
        }
        // Ctrl+click is a right click on macOS, which opens the track menu; Ctrl/Cmd-drag
        // shifts a track when tracks can be shifted
        if (this.config.shiftTracks && event.metaKey) return false;
        return !event.ctrlKey && !event.button;
      })
      .wheelDelta((event: WheelEvent) => {
        // d3's default, which zooms 10 times faster with Ctrl for the small steps of a pinch
        const delta = -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002) * (event.ctrlKey ? 10 : 1);
        // A mouse wheel's notch with Ctrl would zoom 4 times at once; keep a step small
        return Math.max(-TrackViewer.MAX_WHEEL_ZOOM_STEP, Math.min(TrackViewer.MAX_WHEEL_ZOOM_STEP, delta));
      })
      .on('zoom', (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
        this.currentTransform = event.transform;
        this.drawTracks();
        
        // Notify about domain change
        const domain = this.getCurrentDomain();
        this.config.onDomainChange(domain);
      })
      .on('start', (event: any) => {
        // Only change cursor to grabbing if it's a drag (not a wheel zoom)
        if (event.sourceEvent && event.sourceEvent.type === 'mousedown') {
          this.clippedChart.select('.chart-background').style('cursor', 'grabbing');
          this.svg.style('cursor', 'grabbing');
        }
      })
      .on('end', () => {
        this.isDragging = false;
        this.clippedChart.select('.chart-background').style('cursor', 'grab');
        this.svg.style('cursor', '');
      });

    // Apply zoom behavior to the main SVG instead of an overlay
    // This allows individual elements to handle their own mouse events
    this.svg.call(this.zoom);

    this.initializeTrackShift();

    // Create a background rect for empty areas to still capture zoom events
    this.clippedChart
      .insert('rect', ':first-child')
      .attr('class', 'chart-background')
      .attr('width', chartWidth)
      .attr('height', chartHeight)
      .attr('y', -TrackViewer.LABEL_PADDING) // Start above to match clipPath
      .style('fill', 'transparent')
      .style('pointer-events', 'all')
      .style('cursor', 'grab')
      .on('click', () => {
        this.config.onBackgroundClick();
      });
  }
  
  private createContextMenu(): void {
    this.contextMenuController = initTrackViewerContextMenu({
      containerElement: this.containerElement,
      getMenuItems: () => {
        const extraItems = this.config.menuItems();
        return [
          ...extraItems,
          ...(extraItems.length > 0 ? [{ type: 'separator' as const }] : []),
          { label: 'Save as SVG', action: () => this.saveAsSVG() },
          { label: 'Save as PNG', action: () => this.saveAsPNG() },
          { type: 'separator' },
          { label: 'Show track labels', action: () => this.toggleTrackLabels(), checked: () => this.showTrackLabels },
          { label: 'Hide empty tracks', action: () => this.toggleHideEmptyTracks(), checked: () => this.hideEmptyTracks },
          ...(this.trackOrder.length > 0 ? [{ label: 'Reset track order', action: () => this.setTrackOrder([]) }] : []),
          ...(this.trackPlacements.size > 0
            ? [{ label: 'Reset track shifts and directions', action: () => this.resetTrackPlacements() }]
            : [])
        ];
      }
    });
  }

  // The items of a track's menu: its label mode, and the caller's items
  private getTrackMenuItems(track: TrackData): MenuItem[] {
    const chosen = this.trackLabelModes.get(track.id);
    // The default is what the annotations ask, if they agree
    const ownModes = new Set(this.data.annotations
      .filter(annotation => annotation.trackId === track.id && annotation.label && annotation.showLabel !== 'never')
      .map(annotation => annotation.showLabel || 'hover'));
    const ownMode = ownModes.size === 1 ? TRACK_LABEL_MODES.find(({ mode }) => ownModes.has(mode)) : undefined;
    const extraItems = this.config.trackMenuItems(track);
    const placement = this.trackPlacements.get(track.id);
    const placementItems: MenuItem[] = [
      ...(this.config.reverseTracks ? [{
        label: 'Reverse direction',
        checked: () => Boolean(this.trackPlacements.get(track.id)?.reversed),
        action: () => this.setTrackPlacement(track.id, { ...this.trackPlacements.get(track.id), reversed: !this.trackPlacements.get(track.id)?.reversed })
      }] : []),
      ...(this.config.shiftTracks && placement?.offset ? [{
        label: 'Reset shift',
        action: () => this.setTrackPlacement(track.id, { ...this.trackPlacements.get(track.id), offset: 0 })
      }] : [])
    ];

    return [
      { type: 'header', label: track.label },
      {
        label: 'Annotation labels',
        children: [
          {
            label: ownMode ? `Default (${ownMode.label.toLowerCase()})` : 'Default',
            checked: () => !this.trackLabelModes.has(track.id),
            action: () => this.setTrackLabelMode(track.id, null)
          },
          { type: 'separator' },
          ...TRACK_LABEL_MODES.map(({ mode, label }) => ({
            label,
            checked: () => this.trackLabelModes.get(track.id) === mode,
            action: () => this.setTrackLabelMode(track.id, mode)
          }))
        ]
      },
      ...placementItems,
      ...(extraItems.length > 0 ? [{ type: 'separator' as const }, ...extraItems] : [])
    ];
  }

  private openTrackMenu(track: TrackData, clientX: number, clientY: number): void {
    this.contextMenuController?.openAt(clientX, clientY, this.getTrackMenuItems(track));
  }

  private saveAsSVG(): void {
    // Clone the SVG node
    const svgNode = this.svg.node();
    if (!svgNode) return;

    const svgClone = svgNode.cloneNode(true) as SVGSVGElement;
    
    // Apply inline styles from CSS to the clone
    const styleText = this.getInlineStyles(svgClone);
    
    // Add styles inline for standalone SVG
    const styleElement = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleElement.textContent = styleText;
    svgClone.insertBefore(styleElement, svgClone.firstChild);

    // Clean up data-styled attributes from clone
    d3.select(svgClone).selectAll('[data-styled]').attr('data-styled', null);

    // Serialize to string
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgClone);
    
    // Create blob and download
    const blob = new Blob([svgString], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'track-viewer.svg';
    link.click();
    URL.revokeObjectURL(url);
  }

  private saveAsPNG(): void {
    const svgNode = this.svg.node();
    if (!svgNode) return;

    const svgClone = svgNode.cloneNode(true) as SVGSVGElement;
    
    // Apply inline styles from CSS to the clone
    const styleText = this.getInlineStyles(svgClone);
    
    // Add styles inline
    const styleElement = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleElement.textContent = styleText;
    svgClone.insertBefore(styleElement, svgClone.firstChild);

    // Clean up data-styled attributes from clone
    d3.select(svgClone).selectAll('[data-styled]').attr('data-styled', null);

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgClone);
    
    // Create canvas with margin
    const margin = 20; // 20px margin on all sides
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size with higher resolution for better quality + margin
    const scale = 2;
    canvas.width = (this.config.width + margin * 2) * scale;
    canvas.height = (this.config.height + margin * 2) * scale;
    ctx.scale(scale, scale);

    // Create image from SVG
    const img = new Image();
    const blob = new Blob([svgString], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    
    img.onload = () => {
      // Fill white background
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, this.config.width + margin * 2, this.config.height + margin * 2);
      
      // Draw image with margin offset
      ctx.drawImage(img, margin, margin);
      URL.revokeObjectURL(url);
      
      // Convert to PNG and download
      canvas.toBlob((pngBlob) => {
        if (pngBlob) {
          const pngUrl = URL.createObjectURL(pngBlob);
          const link = document.createElement('a');
          link.href = pngUrl;
          link.download = 'track-viewer.png';
          link.click();
          URL.revokeObjectURL(pngUrl);
        }
      });
    };
    
    img.src = url;
  }

  private getInlineStyles(svgElement: SVGSVGElement = this.svg.node()!): string {
    // Get all stylesheets
    const sheets = Array.from(document.styleSheets);
    const cssRules: string[] = [];

    // Extract CSS rules that might apply to SVG content
    sheets.forEach(sheet => {
      try {
        // Check if we can access the stylesheet (same-origin policy)
        const rules = sheet.cssRules || sheet.rules;
        if (rules) {
          Array.from(rules).forEach((rule: any) => {
            if (rule.selectorText) {
              // Include rules that target SVG-related classes or elements
              const selector = rule.selectorText;
              if (
                selector.includes('.track') ||
                selector.includes('.annotation') ||
                selector.includes('.axis') ||
                selector.includes('.primitive') ||
                selector.includes('svg') ||
                selector.includes('text') ||
                selector.includes('rect') ||
                selector.includes('path') ||
                selector.includes('circle') ||
                selector.includes('line') ||
                selector.includes('polygon')
              ) {
                cssRules.push(rule.cssText);
              }
            }
          });
        }
      } catch (e) {
        // Skip stylesheets we can't access (e.g., cross-origin)
      }
    });

    // Work with the provided SVG element (could be clone or original)
    const svg = d3.select(svgElement);

    // Get styles from track labels
    svg.selectAll<SVGTextElement, unknown>('.track-label').each(function() {
      const element = this as SVGTextElement;
      const computed = window.getComputedStyle(element);
      if (!element.hasAttribute('data-styled')) {
        element.setAttribute('data-styled', 'true');
        element.setAttribute('style', 
          `font-family: ${computed.fontFamily}; ` +
          `font-size: ${computed.fontSize}; ` +
          `fill: ${computed.fill || 'currentColor'};`
        );
      }
    });

    // Get styles from annotations and primitives - apply to actual shape elements, not container groups
    svg.selectAll<SVGElement, unknown>('.annotation, .primitive').each(function() {
      const container = this as SVGElement;
      const containerComputed = window.getComputedStyle(container);
      
      // Convert data-label to title element for exported SVG tooltips
      const containerLabel = container.getAttribute('data-label');
      if (containerLabel && !container.querySelector('title')) {
        const titleElement = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        titleElement.textContent = containerLabel;
        container.insertBefore(titleElement, container.firstChild);
        container.removeAttribute('data-label');
      }
      
      // Find the actual shape element(s) inside the container (path, rect, circle, line, polygon, etc.)
      const shapeElements = container.querySelectorAll('path, rect, circle, line, polygon, ellipse');
      
      shapeElements.forEach((shapeElement: Element) => {
        const shape = shapeElement as SVGElement;
        const computed = window.getComputedStyle(shape);
        
        if (!shape.hasAttribute('data-styled')) {
          shape.setAttribute('data-styled', 'true');
          const styleProps: string[] = [];
          
          // For fill: use the shape's computed fill, or fall back to container's fill if shape has none/default
          const shapeFill = computed.fill;
          const containerFill = containerComputed.fill;
          if (shapeFill && shapeFill !== 'none' && shapeFill !== 'rgb(0, 0, 0)') {
            // Shape has explicit fill
            styleProps.push(`fill: ${shapeFill}`);
          } else if (containerFill && containerFill !== 'none' && containerFill !== 'rgb(0, 0, 0)') {
            // Use container's fill (inherited)
            styleProps.push(`fill: ${containerFill}`);
          }
          
          if (computed.stroke && computed.stroke !== 'none') styleProps.push(`stroke: ${computed.stroke}`);
          if (computed.strokeWidth) styleProps.push(`stroke-width: ${computed.strokeWidth}`);
          if (computed.opacity && computed.opacity !== '1') styleProps.push(`opacity: ${computed.opacity}`);
          
          if (styleProps.length > 0) {
            const existingStyle = shape.getAttribute('style') || '';
            shape.setAttribute('style', existingStyle + ' ' + styleProps.join('; ') + ';');
          }
        }
      });
    });

    // Return combined CSS
    return cssRules.join('\n');
  }

  private toggleTrackLabels(): void {
    this.showTrackLabels = !this.showTrackLabels;
    
    // Toggle visibility of the entire labels container
    const labelsContainer = this.chart.select('.track-labels-container');
    labelsContainer.style('display', this.showTrackLabels ? '' : 'none');
    
    // Adjust left margin based on label visibility
    if (this.showTrackLabels) {
      // Restore the calculated margin for labels
      this.updateMarginAndLayout();
    } else {
      // Use minimal margin when labels are hidden
      this.config.margin.left = this.originalLeftMargin;
      this.updateChartWidth();
    }
  }

  // Apply a changed width or left margin to the chart area, while keeping the visible domain
  private updateChartWidth(): void {
    const domain = this.getCurrentDomain();
    const chartWidth = this.config.width - this.config.margin.left - this.config.margin.right;
    const chartHeight = this.config.height - this.config.margin.top - this.config.margin.bottom;

    this.chart.attr('transform', `translate(${this.config.margin.left},${this.config.margin.top})`);
    this.updateLabelHandles();
    this.x.range([0, chartWidth]);
    this.svg.select('clipPath rect').attr('width', chartWidth);
    this.clippedChart.select('.chart-background').attr('width', chartWidth);
    this.zoom
      .translateExtent([[0, 0], [chartWidth, chartHeight]])
      .extent([[0, 0], [chartWidth, chartHeight]]);

    // The zoom transform is in pixels, so it has to be adjusted to the new range to keep
    // showing the same domain. This triggers a zoom event, which redraws the tracks.
    // Applying it interrupts a running zoom transition, such as one that changes the
    // height, and so the width, as it shows or hides tracks; that one is continued to
    // its target, which needs another transform at this width, for the time it had left.
    const target = this.zoomTarget;
    const k = this.currentTransform.k;
    const transform = d3.zoomIdentity
      .translate(-this.x(domain[0]) * k, this.currentTransform.y)
      .scale(k);
    this.svg.call(this.zoom.transform, transform);
    if (target) {
      this.animateToDomain(target.domain, Math.max(0, target.endTime - Date.now()));
    }
  }

  private toggleHideEmptyTracks(): void {
    this.setHideEmptyTracks(!this.hideEmptyTracks);
    this.config.onHideEmptyTracksChange(this.hideEmptyTracks);
  }

  // How an annotation's label is shown: as its track's chosen mode, or as the annotation asks.
  // Annotations that never have a label keep that.
  private labelModeOf(annotation: AnnotationData): string {
    const own = annotation.showLabel || 'hover';
    if (own === 'never') return own;
    return this.trackLabelModes.get(annotation.trackId) ?? own;
  }

  // Show or hide a label group according to its showLabel mode (hover is handled by the
  // annotation's event handlers)
  private applyLabelVisibility(labelGroup: Selection<SVGGElement, unknown, null, undefined>): void {
    const label = labelGroup.select('.annotation-label');
    const showLabel = label.attr('data-show-label');

    let visible: boolean;
    if (showLabel === 'always') {
      visible = true;
    } else if (showLabel === 'never') {
      visible = false;
    } else if (showLabel === 'auto') {
      // Set by updateAutoLabelFits()
      visible = label.attr('data-fits') === 'true';
    } else {
      // 'hover'
      visible = false;
    }
    labelGroup.style('display', visible ? '' : 'none');
  }
 

  // Helper methods for track heights
  private getTrackHeight(track: TrackData): number {
    return track.height || this.config.trackHeight;
  }

  private getTotalTracksHeight(): number {
    return this.getShownTracks().reduce((total, track) => total + this.getTrackHeight(track), 0);
  }

  // The tracks that are drawn: all of them, or with hideEmptyTracks only those with an annotation
  // in the visible domain
  private getShownTracks(): TrackData[] {
    if (!this.hideEmptyTracks) {
      return this.data.tracks;
    }
    const [start, end] = this.getCurrentDomain();
    const filled = new Set(this.data.annotations
      .filter(annotation => {
        const [placedStart, placedEnd] = this.placeSpan(annotation.trackId, annotation.start, annotation.end);
        return placedEnd >= start && placedStart <= end;
      })
      .map(annotation => annotation.trackId));
    return this.data.tracks.filter(track => filled.has(track.id));
  }

  // Stack the shown tracks and their labels, hide the others, and fit the height to them.
  // Does nothing when the same tracks are shown as before, unless forced.
  private applyTrackLayout(force: boolean = false): void {
    const shownTracks = this.getShownTracks();
    const key = shownTracks.map(track => track.id).join('\n');
    if (!force && key === this.trackLayoutKey) {
      return;
    }
    this.trackLayoutKey = key;

    this.trackYPositions = new Map();
    let y = 0;
    shownTracks.forEach(track => {
      this.trackYPositions.set(track.id, y);
      y += this.getTrackHeight(track);
    });

    const position = (selection: Selection<SVGGElement, TrackData, SVGGElement, unknown>) => selection
      .style('display', (d: TrackData) => this.trackYPositions.has(d.id) ? null : 'none')
      .attr('transform', (d: TrackData) => `translate(0, ${this.trackYPositions.get(d.id) ?? 0})`);
    position(this.trackGroups);
    position(this.labelGroups);

    this.updateHeight();
  }

  private updateHeight(): void {
    const newHeight = this.getTotalTracksHeight() + this.config.margin.top + this.config.margin.bottom;
    this.config.height = newHeight;
    this.svg.attr('height', newHeight);

    // Update x-axis position
    const chartHeight = this.getTotalTracksHeight();
    this.xAxisGroup.attr('transform', `translate(0, ${chartHeight})`);

    // Update clipping path height
    this.svg.select('clipPath rect')
      .attr('height', chartHeight + TrackViewer.LABEL_PADDING); // Add padding for labels

    // Update chart background height
    this.clippedChart.select('.chart-background')
      .attr('height', chartHeight + TrackViewer.LABEL_PADDING); // Add padding for labels
  }

  private createTrackGroups(): void {
    this.trackGroups = this.clippedChart
      .selectAll<SVGGElement, TrackData>('.track')
      .data(this.data.tracks, (d: TrackData) => d.id)
      .join('g')
      .attr('id', (d: TrackData) => d.id)
      .attr('class', 'track');

    // Create or select a single container group for all track labels
    let labelsContainer = this.chart.select<SVGGElement>('.track-labels-container');
    if (labelsContainer.empty()) {
      labelsContainer = this.chart
        .append('g')
        .attr('class', 'track-labels-container');
    }
    labelsContainer.style('display', this.showTrackLabels ? '' : 'none');

    // Add track labels (these should be outside the clipped area)
    this.labelGroups = labelsContainer
      .selectAll<SVGGElement, TrackData>('.track-label-group')
      .data(this.data.tracks, (d: TrackData) => d.id)
      .join('g')
      .attr('id', (d: TrackData) => `${d.id}-label`)
      .attr('class', 'track-label-group')
      .classed('selected', (d: TrackData) => d.id === this.selectedTrackId);

    if (this.trackLabelsClickable) {
      this.labelGroups
        .classed('clickable', true)
        .attr('tabindex', 0)
        .attr('role', 'button')
        .attr('aria-label', (d: TrackData) => d.label)
        .on('click', (event: MouseEvent, d: TrackData) => {
          event.stopPropagation();
          this.config.onTrackLabelClick(d);
        })
        .on('keydown', (event: KeyboardEvent, d: TrackData) => {
          // Alt with the arrow keys moves the track; the menu key opens its menu
          if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
            this.moveTrack(d.id, event.key === 'ArrowUp' ? -1 : 1);
            this.focusTrackLabel(d.id);
            return;
          }
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            const rect = (event.currentTarget as Element).getBoundingClientRect();
            this.openTrackMenu(d, rect.left, rect.bottom);
            return;
          }
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.config.onTrackLabelClick(d);
        });
    }

    // The label column of each track is a handle to drag the track to another place by
    this.labelGroups
      .selectAll('.track-label-handle')
      .data((d: TrackData) => [d])
      .join(enter => enter.insert('rect', ':first-child'))
      .attr('class', 'track-label-handle')
      .attr('y', 0)
      .attr('height', (d: TrackData) => this.getTrackHeight(d))
      .style('fill', 'transparent')
      .style('cursor', 'grab')
      .on('mouseenter', (event: MouseEvent) => { d3.select(event.currentTarget as SVGRectElement).style('fill', TrackViewer.HANDLE_HOVER_FILL); })
      .on('mouseleave', (event: MouseEvent) => { d3.select(event.currentTarget as SVGRectElement).style('fill', 'transparent'); });
    this.updateLabelHandles();
    this.labelGroups.call(
      (d3.drag() as any)
        .container(() => this.chart.node()!)
        .clickDistance(TrackViewer.TRACK_DRAG_THRESHOLD)
        .filter((event: any) => !event.ctrlKey && !event.button)
        .on('start', (event: any, d: TrackData) => this.startTrackDrag(event.y, d))
        .on('drag', (event: any, d: TrackData) => this.dragTrack(event.y, d))
        .on('end', (_event: any, d: TrackData) => this.endTrackDrag(d))
    );

    this.labelGroups
      .selectAll('.track-label')
      .data((d: TrackData) => [d])
      .join('text')
      .attr('class', 'track-label')
      .attr('x', -10)
      .attr('y', (d: TrackData) => this.getTrackHeight(d) / 2)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'end')
      .text((d: TrackData) => d.label);
    this.markPlacedLabels();

    this.applyTrackLayout(true);
  }

  // The drag handles span the label column, whose width follows the labels
  private updateLabelHandles(): void {
    this.labelGroups?.selectAll('.track-label-handle')
      .attr('x', -this.config.margin.left)
      .attr('width', this.config.margin.left);
  }

  // Place a track and its label at a vertical position, in a transition when a duration is given
  private positionTrack(id: string, y: number, duration: number = 0): void {
    [this.trackGroups, this.labelGroups].forEach(groups => {
      const group = groups.filter((d: TrackData) => d.id === id);
      const target = duration > 0 ? group.transition('track-drag').duration(duration) : group.interrupt('track-drag');
      (target as any).attr('transform', `translate(0, ${y})`);
    });
  }

  private startTrackDrag(y: number, track: TrackData): void {
    const top = this.trackYPositions.get(track.id);
    if (top === undefined) return;
    const shown = this.getShownTracks();
    const middles = shown
      .filter(other => other.id !== track.id)
      .map(other => this.trackYPositions.get(other.id)! + this.getTrackHeight(other) / 2);
    this.trackDrag = { id: track.id, startY: y, startTop: top, shown, middles, index: shown.indexOf(track), active: false };
  }

  // Move the dragged track with the pointer, and the others out of the way of where it would go
  private dragTrack(y: number, track: TrackData): void {
    const drag = this.trackDrag;
    if (!drag || drag.id !== track.id) return;
    const dy = y - drag.startY;
    if (!drag.active) {
      if (Math.abs(dy) < TrackViewer.TRACK_DRAG_THRESHOLD) return;
      drag.active = true;
      this.hideTooltip();
      this.svg.classed('track-dragging', true).style('cursor', 'grabbing');
      // The labels of annotations stay behind in their own layer, so they are hidden meanwhile
      this.clippedChart.select('.annotation-labels-layer').style('display', 'none');
      [this.trackGroups, this.labelGroups].forEach(groups =>
        groups.filter((d: TrackData) => d.id === track.id).classed('dragging', true).raise());
      this.trackGroups.filter((d: TrackData) => d.id === track.id).style('opacity', 0.8);
      this.labelGroups.filter((d: TrackData) => d.id === track.id)
        .select('.track-label-handle').style('fill', TrackViewer.HANDLE_DRAG_FILL);
    }

    const height = this.getTrackHeight(track);
    const top = Math.max(0, Math.min(this.getTotalTracksHeight() - height, drag.startTop + dy));
    this.positionTrack(track.id, top);

    // It passes another track when its middle passes where that track's middle was. Where
    // it is dragged to counts, not where it is shown: at the top and bottom it is held back
    // by the edge, and its middle may not reach the middle of the track at the edge
    const others = drag.shown.filter(other => other.id !== track.id);
    const middle = drag.startTop + dy + height / 2;
    const index = drag.middles.filter(otherMiddle => otherMiddle < middle).length;
    if (index === drag.index) return;
    drag.index = index;
    let next = 0;
    others.forEach((other, i) => {
      if (i === index) next += height;
      this.positionTrack(other.id, next, 150);
      next += this.getTrackHeight(other);
    });
  }

  private endTrackDrag(track: TrackData): void {
    const drag = this.trackDrag;
    this.trackDrag = null;
    if (!drag || drag.id !== track.id || !drag.active) return;

    this.svg.classed('track-dragging', false).style('cursor', '');
    this.clippedChart.select('.annotation-labels-layer').style('display', null);
    [this.trackGroups, this.labelGroups].forEach(groups => groups.classed('dragging', false).interrupt('track-drag'));
    this.trackGroups.style('opacity', null);
    this.labelGroups.select('.track-label-handle').style('fill', 'transparent');

    const others = drag.shown.filter(other => other.id !== track.id);
    if (others.length > 0 && drag.index !== drag.shown.indexOf(track)) {
      // Among all tracks, hidden ones too, it goes right after the shown track it was dropped
      // below, or right before the one it was dropped above
      const ids = this.data.tracks.map(other => other.id).filter(id => id !== track.id);
      const at = drag.index > 0
        ? ids.indexOf(others[drag.index - 1].id) + 1
        : ids.indexOf(others[0].id);
      ids.splice(at, 0, track.id);
      this.applyTrackOrder(ids);
    } else {
      // Dropped where it was
      this.applyTrackLayout(true);
      this.drawTracks();
    }
  }

  // Put the tracks in a new order of the user's, kept for tracks that come and go
  private applyTrackOrder(ids: string[]): void {
    // The tracks of the old order that aren't there now keep their place after the track before them
    const known = [...this.trackOrder, ...ids.filter(id => !this.trackOrder.includes(id))];
    this.trackOrder = orderTracks(known.map(id => ({ id })), ids).map(({ id }) => id);
    this.data.tracks = orderTracks(this.sourceTracks, this.trackOrder);
    this.applyTrackLayout(true);
    this.drawTracks();
    this.config.onTrackOrderChange([...this.trackOrder]);
  }

  private focusTrackLabel(id: string): void {
    (this.labelGroups.filter((d: TrackData) => d.id === id).node() as SVGGElement | null)?.focus();
  }

  private drawTracks(): void {
    const xz = this.currentTransform.rescaleX(this.x);

    // Update axis, with about a tick per 100 px, so its labels don't run into each other
    // in a narrow viewer
    const [rangeStart, rangeEnd] = xz.range();
    const tickCount = Math.max(2, Math.floor(Math.abs(rangeEnd - rangeStart) / 100));
    this.xAxisGroup.call(d3.axisBottom(xz).ticks(tickCount));
    
    // Add CSS class to axis text for styling
    this.xAxisGroup.selectAll('text')
      .attr('class', 'axis-label');

    // Early return if no tracks have been created yet
    if (!this.trackGroups) {
      return;
    }

    // Show the tracks that have something in view, when empty ones are hidden
    this.applyTrackLayout();

    // Collect all labels data to render them in a separate layer on top
    const allLabelsData: Array<{ annotation: AnnotationData; trackData: TrackData; x: number; y: number; width: number; height: number; trackY: number }> = [];

    // Update annotations and primitives for each track
    this.trackGroups.each((trackData: TrackData, trackIndex: number, trackNodes: SVGGElement[] | ArrayLike<SVGGElement>) => {
      // Hidden tracks have nothing in view; they are drawn again once they are shown
      const trackY = this.trackYPositions.get(trackData.id);
      if (trackY === undefined) {
        return;
      }
      const trackGroup = d3.select(trackNodes[trackIndex]);

      // Get annotations and primitives for this track
      const trackAnnotations = this.data.annotations.filter(ann => ann.trackId === trackData.id);
      const trackPrimitives = (this.data.primitives || []).filter(prim => prim.trackId === trackData.id);

      // Combine primitives and annotations into a single array for rendering
      // Primitives go first so they render behind annotations
      const allElements: Array<{ type: 'primitive'; data: DrawingPrimitive } | { type: 'annotation'; data: AnnotationData }> = [
        ...trackPrimitives.map(p => ({ type: 'primitive' as const, data: p })),
        ...trackAnnotations.map(a => ({ type: 'annotation' as const, data: a }))
      ];

      // Use proper D3 data binding to manage element lifecycle
      type ElementType = { type: 'primitive'; data: DrawingPrimitive } | { type: 'annotation'; data: AnnotationData };
      const elementGroups = (trackGroup
        .selectAll('g.element') as Selection<SVGGElement, ElementType, SVGGElement, unknown>)
        .data(allElements, (d: ElementType) => d.data.id)
        .join(
          // Enter: create new groups
          (enter: Selection<EnterElement, ElementType, SVGGElement, unknown>) => enter.append('g'),
          // Update: existing groups (no action needed)
          (update: Selection<SVGGElement, ElementType, SVGGElement, unknown>) => update,
          // Exit: remove groups that are no longer in data
          (exit: Selection<SVGGElement, ElementType, SVGGElement, unknown>) => exit.remove()
        )
        .attr('id', (d: ElementType) => d.data.id)
        .attr('class', (d: ElementType) => {
          if (d.type === 'primitive') {
            return `element ${d.type} ${d.data.type} ${d.data.class}`;
          } else {
            return `element ${d.type} ${d.data.type} ${d.data.classes.join(' ')}`;
          }
        });

      // Clear existing content in each group and render
      const self = this;
      elementGroups.each(function(this: SVGGElement, d: ElementType) {
        const group = d3.select(this) as Selection<SVGGElement, unknown, null, undefined>;
        
        // Clear the group content
        group.selectAll('*').remove();
        
        // Render the element
        if (d.type === 'primitive') {
          self.renderPrimitive(group, d.data, xz, trackData);
        } else {
          self.renderAnnotation(group, d.data, xz, trackData, allLabelsData, trackY);
        }
      });
    });

    // Render all labels in a separate layer on top
    this.renderAllLabels(allLabelsData, xz);
  }

  private renderAnnotation(
    container: Selection<SVGGElement, unknown, null, undefined>,
    annotation: AnnotationData,
    xScale: ScaleLinear<number, number>,
    trackData: TrackData,
    labelsData?: Array<{ annotation: AnnotationData; trackData: TrackData; x: number; y: number; width: number; height: number; trackY: number }>,
    trackY: number = 0
  ): void {
    const [start, end] = this.placeSpan(annotation.trackId, annotation.start, annotation.end);
    const x = xScale(start);
    const width = Math.max(1, xScale(end) - xScale(start));
    
    const trackHeight = this.getTrackHeight(trackData);
    
    // Calculate height based on heightFraction if provided, otherwise use default
    const fullHeight = annotation.heightFraction !== undefined
      ? trackHeight * annotation.heightFraction
      : trackHeight / 2;
    const height = Math.max(1, fullHeight - (annotation.heightInset ?? 0));
    
    // Center the annotation vertically in the track
    //const cy = (trackHeight - height) / 2;
    const y = trackHeight - (annotation.fy !== undefined ? annotation.fy * trackHeight : trackHeight / 2); // Use custom fy or center of track


    let element: Selection<any, unknown, null, undefined>;

    switch (annotation.type) {
      case 'arrow':
        element = this.renderArrow(container, x, y, width, height, this.placeDirection(annotation.trackId, annotation.direction));
        break;
      case 'circle':
        element = this.renderCircle(container, x, y, height);
        break;
      case 'triangle':
        element = this.renderTriangle(container, x, y, height);
        break;
      case 'pin':
        element = this.renderPin(container, x, y, height);
        break;
      case 'box':
      default:
        element = this.renderBox(container, x, y, width, height, annotation.corner_radius || 0);
        break;
    }

    // Put an opaque copy of the shape underneath, so that primitives (e.g. a horizontal line)
    // don't show through when the annotation is semi-transparent
    if (annotation.type !== 'pin') {
      element.clone(false)
        .attr('class', 'annotation-backdrop')
        .style('fill', 'white')
        .style('stroke', 'white')
        .style('pointer-events', 'none')
        .lower();
    }

    // Apply common styling and event handlers
    // Set data-label on the container (the group with .annotation class) for export
    container.attr('data-label', annotation.label);
    
    element
      .attr('data-annotation-id', annotation.id) // Add data attribute for label handling
      .style('cursor', 'pointer')
      .style('pointer-events', 'all'); // Ensure annotations can receive mouse events

    // Apply custom fill and stroke if specified
    if (annotation.fill) {
      element.style('fill', annotation.fill);
    }
    if (annotation.stroke) {
      element.style('stroke', annotation.stroke);
    }
    if (annotation.opacity !== undefined) {
      element.style('opacity', annotation.opacity);
    }

    element
      .on('mouseover', (event: any) => {
        // Don't change appearance if we're currently dragging
        if (this.isDragging) return;
        
        element.classed('hovered', true);
        // Show hidden labels (with a background) on hover - find label in the labels layer
        this.clippedChart.selectAll<SVGGElement, unknown>(`.annotation-label-group[data-annotation-id="${annotation.id}"]`)
          .filter(function() { return this.style.display === 'none'; })
          .style('display', 'block')
          .select('.annotation-label-background')
          .style('display', '');
        // Only show tooltip if tooltip content is provided
        if (annotation.tooltip !== undefined) {
          this.showTooltip(event, annotation, trackData);
        }
        this.config.onAnnotationHover(annotation, trackData, event);
      })
      .on('mouseout', () => {
        element.classed('hovered', false);
        // Hide hover labels again, unless their mode shows them
        this.clippedChart.selectAll<SVGGElement, unknown>(`.annotation-label-group[data-annotation-id="${annotation.id}"]`)
          .each((_, i, nodes) => {
            const labelGroup = d3.select(nodes[i]);
            this.applyLabelVisibility(labelGroup);
            // Always hide background on mouseout
            labelGroup.select('.annotation-label-background').style('display', 'none');
          });
        // Always try to hide tooltip on mouseout
        this.hideTooltip();
      });

    // Handle clicks on the container rather than on the shape: the shape is recreated on every
    // redraw, so if a (small) pan happens between mousedown and mouseup, the click is
    // dispatched to the container instead
    container.on('click', () => {
      this.config.onAnnotationClick(annotation, trackData);
      this.handlePossibleDoubleClick(annotation);
    });

    // Collect label data for rendering in a separate layer
    if (labelsData && annotation.label && this.labelModeOf(annotation) !== 'never') {
      labelsData.push({ annotation, trackData, x, y, width, height, trackY });
    }
  }

  // Double clicking a box or arrow zooms to it (its clicks have selected it already). Double
  // clicks are detected from the clicks rather than with dblclick events: a click usually leads
  // to a redraw, which replaces the clicked shape, and then browsers don't see the next click
  // on the new shape as part of a double click.
  private handlePossibleDoubleClick(annotation: AnnotationData): void {
    const now = Date.now();
    const isDoubleClick = this.lastAnnotationClick?.id === annotation.id
      && now - this.lastAnnotationClick.time < TrackViewer.DOUBLE_CLICK_INTERVAL;
    // A third click starts a new double click, rather than completing another one
    this.lastAnnotationClick = isDoubleClick ? null : { id: annotation.id, time: now };
    if (!isDoubleClick) return;

    // Other annotations are points, so they keep d3's default double-click zoom
    const zoomOnDoubleClick = annotation.zoomOnDoubleClick ?? (annotation.type === 'box' || annotation.type === 'arrow');
    if (!zoomOnDoubleClick) return;

    this.lastAnnotationDoubleClickTime = now;
    const [start, end] = this.placeSpan(annotation.trackId, annotation.start, annotation.end);
    const margin = (end - start) * (1 - TrackViewer.ZOOM_TO_ANNOTATION_FILL) / 2 / TrackViewer.ZOOM_TO_ANNOTATION_FILL;
    this.zoomTo(start - margin, end + margin);
  }

  // The extent a track is mirrored in when reversed: its own, or that of its content
  private trackExtent(trackId: string): [number, number] {
    const known = this.trackExtents.get(trackId);
    if (known) return known;
    const track = this.data.tracks.find(candidate => candidate.id === trackId);
    let extent = track?.extent;
    if (!extent) {
      const ends = [
        ...this.data.annotations.filter(annotation => annotation.trackId === trackId)
          .flatMap(annotation => [annotation.start, annotation.end]),
        ...(this.data.primitives || []).filter(primitive => primitive.trackId === trackId)
          .flatMap(primitive => [primitive.start, primitive.end])
          .filter((position): position is number => position !== undefined)
      ];
      extent = ends.length > 0 ? [Math.min(...ends), Math.max(...ends)] : [0, 0];
    }
    this.trackExtents.set(trackId, extent);
    return extent;
  }

  // Where a span of a track is drawn: mirrored in the track's extent when it is reversed,
  // then shifted by its offset. Infinite ends, of primitives open at an end, stay infinite.
  private placeSpan(trackId: string, start: number, end: number): [number, number] {
    const placement = this.trackPlacements.get(trackId);
    if (!placement) return [start, end];
    const offset = placement.offset ?? 0;
    if (!placement.reversed) return [start + offset, end + offset];
    const [low, high] = this.trackExtent(trackId);
    return [low + high - end + offset, low + high - start + offset];
  }

  // The direction an arrow points in, turned around on a reversed track
  private placeDirection(trackId: string, direction?: 'left' | 'right'): 'left' | 'right' | undefined {
    if (!direction || !this.trackPlacements.get(trackId)?.reversed) return direction;
    return direction === 'left' ? 'right' : 'left';
  }

  // Where a primitive is drawn from and to; an open end reaches the edge of the chart
  private primitiveX(primitive: DrawingPrimitive, xScale: ScaleLinear<number, number>): [number, number] {
    const range = xScale.range();
    const [start, end] = this.placeSpan(primitive.trackId, primitive.start ?? -Infinity, primitive.end ?? Infinity);
    return [
      Number.isFinite(start) ? xScale(start) : range[0],
      Number.isFinite(end) ? xScale(end) : range[1]
    ];
  }

  // Ctrl/Cmd-dragging a track shifts it along the axis. The drag starts on the chart, on
  // the track's content or the background around it, before the zoom would pan instead.
  private initializeTrackShift(): void {
    if (!this.config.shiftTracks) return;
    this.clippedChart.call(
      (d3.drag() as any)
        .container(() => this.chart.node()!)
        .filter((event: any) => (event.ctrlKey || event.metaKey) && !event.button
          && this.trackAt(d3.pointer(event, this.chart.node())[1]) !== undefined)
        .on('start', (event: any) => this.startTrackShift(event.x, event.y))
        .on('drag', (event: any) => this.shiftTrack(event.x))
        .on('end', () => this.endTrackShift())
    );
  }

  private startTrackShift(x: number, y: number): void {
    const track = this.trackAt(y);
    if (!track) return;
    this.trackShift = { id: track.id, startX: x, startOffset: this.trackPlacements.get(track.id)?.offset ?? 0, moved: false };
  }

  // Shift the track by as much of the domain as the pointer moved over, at the current zoom
  private shiftTrack(x: number): void {
    const shift = this.trackShift;
    if (!shift) return;
    if (!shift.moved) {
      shift.moved = true;
      this.isDragging = true;
      this.hideTooltip();
      this.svg.classed('track-shifting', true).style('cursor', 'ew-resize');
    }
    const xz = this.currentTransform.rescaleX(this.x);
    const offset = Math.round(shift.startOffset + xz.invert(x) - xz.invert(shift.startX));
    this.placeTrack(shift.id, { ...this.trackPlacements.get(shift.id), offset });
    this.drawTracks();
  }

  private endTrackShift(): void {
    const shift = this.trackShift;
    this.trackShift = null;
    if (!shift?.moved) return;
    this.isDragging = false;
    this.svg.classed('track-shifting', false).style('cursor', '');
    this.config.onTrackPlacementsChange(this.getTrackPlacements());
  }

  // Keep a track's placement, or forget it when it leaves the track as it is
  private placeTrack(trackId: string, placement: TrackPlacement | null): void {
    const wasReversed = Boolean(this.trackPlacements.get(trackId)?.reversed);
    const normal = TrackViewer.normalPlacement(placement);
    if (normal) this.trackPlacements.set(trackId, normal);
    else this.trackPlacements.delete(trackId);
    this.markPlacedLabels();
    // The mark of a reversed track takes room in the label column
    if (Boolean(normal?.reversed) !== wasReversed) this.updateMarginAndLayout();
  }

  // The labels of shifted and reversed tracks are marked with classes, e.g. to style them,
  // and those of reversed tracks with an icon after them: two arrows, pointing either way
  private markPlacedLabels(): void {
    if (!this.labelGroups) return;
    const reversed = (d: TrackData) => Boolean(this.trackPlacements.get(d.id)?.reversed);
    const size = TrackViewer.REVERSED_ICON_SIZE;
    this.labelGroups
      .classed('shifted', (d: TrackData) => Boolean(this.trackPlacements.get(d.id)?.offset))
      .classed('reversed', reversed);
    this.labelGroups.select('.track-label')
      .attr('x', (d: TrackData) => reversed(d) ? -10 - size - TrackViewer.REVERSED_ICON_GAP : -10);

    const icons = this.labelGroups
      .selectAll<SVGGElement, TrackData>('.track-reversed-icon')
      .data((d: TrackData) => reversed(d) ? [d] : [])
      .join(enter => {
        const icon = enter.append('g').attr('class', 'track-reversed-icon');
        icon.append('title').text('Reversed');
        // A transparent square, so the title shows anywhere on the icon
        icon.append('rect').attr('width', size).attr('height', size).style('fill', 'transparent');
        icon.append('path')
          .attr('d', 'M0.5 3H9M7 1L9 3L7 5M9.5 7H1M3 5L1 7L3 9')
          .style('fill', 'none')
          .style('stroke', 'currentColor')
          .style('stroke-width', 1.2)
          .style('stroke-linecap', 'round')
          .style('stroke-linejoin', 'round');
        return icon;
      });
    icons.attr('transform', (d: TrackData) => `translate(${-10 - size}, ${(this.getTrackHeight(d) - size) / 2})`);
  }

  // A placement with only what changes the track: none when it leaves the track as it is
  private static normalPlacement(placement: TrackPlacement | null | undefined): TrackPlacement | null {
    const offset = Number.isFinite(placement?.offset) ? placement!.offset! : 0;
    const reversed = placement?.reversed === true;
    if (offset === 0 && !reversed) return null;
    return { ...(offset !== 0 ? { offset } : {}), ...(reversed ? { reversed } : {}) };
  }

  private static placementMap(placements: Record<string, TrackPlacement>): Map<string, TrackPlacement> {
    const map = new Map<string, TrackPlacement>();
    Object.entries(placements).forEach(([id, placement]) => {
      const normal = TrackViewer.normalPlacement(placement);
      if (normal) map.set(id, normal);
    });
    return map;
  }

  private renderPrimitive(
    container: Selection<SVGGElement, unknown, null, undefined>,
    primitive: DrawingPrimitive,
    xScale: ScaleLinear<number, number>,
    trackData: TrackData
  ): void {
    const trackHeight = this.getTrackHeight(trackData);
    
    let element: Selection<any, unknown, null, undefined>;

    switch (primitive.type) {
      case 'horizontal-line':
        element = this.renderHorizontalLine(container, primitive, xScale, trackHeight);
        break;
      case 'background':
        element = this.renderBackground(container, primitive, xScale, trackHeight);
        break;
      default:
        // Unknown primitive type, skip
        return;
    }

    // Apply styling (no event handlers for primitives)
    element.attr('class', `primitive ${primitive.class}`);
    
    // Apply custom styling if specified
    if (primitive.stroke) {
      element.style('stroke', primitive.stroke);
    } else if (primitive.type === 'horizontal-line') {
      // Default stroke for lines if not specified
      element.style('stroke', 'currentColor');
    }
    if (primitive.fill) {
      element.style('fill', primitive.fill);
    } else if (primitive.type === 'background') {
      // Default fill for backgrounds if not specified
      element.style('fill', 'none');
    }
    if (primitive.opacity !== undefined) {
      element.style('opacity', primitive.opacity);
    }
  }

  private renderHorizontalLine(
    container: Selection<SVGGElement, unknown, null, undefined>,
    primitive: DrawingPrimitive,
    xScale: ScaleLinear<number, number>,
    trackHeight: number
  ): Selection<SVGLineElement, unknown, null, undefined> {
    const [x1, x2] = this.primitiveX(primitive, xScale);

    const y = trackHeight - (primitive.fy !== undefined ? primitive.fy * trackHeight : trackHeight / 2); // Use custom fy or center of track

    // Round to nearest pixel to avoid anti-aliasing blur
    const roundedY = Math.round(y) + 0.5; // Add 0.5 for crisp 1px lines

    return container
      .append('line')
      .attr('x1', x1)
      .attr('x2', x2)
      .attr('y1', roundedY)
      .attr('y2', roundedY)
      .style('stroke-width', 1)
      .style('shape-rendering', 'crispEdges'); // Ensure crisp rendering
  }

  private renderBackground(
    container: Selection<SVGGElement, unknown, null, undefined>,
    primitive: DrawingPrimitive,
    xScale: ScaleLinear<number, number>,
    trackHeight: number
  ): Selection<SVGRectElement, unknown, null, undefined> {
    const [x1, x2] = this.primitiveX(primitive, xScale);

    return container
      .append('rect')
      .attr('x', x1)
      .attr('y', 0)
      .attr('width', x2 - x1)
      .attr('height', trackHeight);
  }

  private renderBox(
    container: Selection<SVGGElement, unknown, null, undefined>,
    x: number,
    y: number,
    width: number,
    height: number,
    corner_radius: number = 0
  ): Selection<SVGRectElement, unknown, null, undefined> {
    return container
      .append('rect')
      .attr('x', x)
      .attr('y', y - height / 2)
      .attr('width', width)
      .attr('height', height)
      .attr('rx', corner_radius)
      .attr('ry', corner_radius);
  }

  private renderArrow(
    container: Selection<SVGGElement, unknown, null, undefined>,
    x: number,
    y: number,
    width: number,
    height: number,
    direction: 'left' | 'right' | undefined
  ): Selection<SVGPathElement, unknown, null, undefined> {
    const arrowHeadWidth = Math.min(width * 0.2, height * 0.5, 8); // Limit arrow head size
    const bodyWidth = width - arrowHeadWidth;

    let pathData: string;

    const y1 = y - height / 2;
    const y2 = y + height / 2;
    if (direction === 'right') {
      // Arrow pointing right: rectangular body + triangular head
      pathData = `
        M ${x} ${y1}
        L ${x + bodyWidth} ${y1}
        L ${x + width} ${y}
        L ${x + bodyWidth} ${y2}
        L ${x} ${y2}
        Z
      `;
    } else if (direction === 'left') {
      // Arrow pointing left: triangular head + rectangular body
      pathData = `
        M ${x} ${y}
        L ${x + arrowHeadWidth} ${y1}
        L ${x + width} ${y1}
        L ${x + width} ${y2}
        L ${x + arrowHeadWidth} ${y2}
        Z
      `;
    } else {
      // No direction specified, render as elongated hexagon
      const indent = Math.min(width * 0.1, height * 0.3, 4);
      pathData = `
        M ${x + indent} ${y1}
        L ${x + width - indent} ${y1}
        L ${x + width} ${y}
        L ${x + width - indent} ${y2}
        L ${x + indent} ${y2}
        L ${x} ${y}
        Z
      `;
    }

    return container
      .append('path')
      .attr('d', pathData);
  }

  private renderCircle(
    container: Selection<SVGGElement, unknown, null, undefined>,
    x: number,
    y: number,
    height: number
  ): Selection<SVGCircleElement, unknown, null, undefined> {

    return container
      .append('circle')
      .attr('cx', x)
      .attr('cy', y)
      .attr('r', height / 2)
      .attr('class', 'annotation-marker');
  }

  private renderTriangle(
    container: Selection<SVGGElement, unknown, null, undefined>,
    x: number,
    y: number,
    height: number = 0.5
  ): Selection<SVGPolygonElement, unknown, null, undefined> {
    const baseWidth = height * 0.8;
    const points = [
      [x - baseWidth / 2, y + height],
      [x, y],
      [x + baseWidth / 2, y + height]
    ].map(p => p.join(',')).join(' ');

    return container
      .append('polygon')
      .attr('points', points)
      .attr('class', 'annotation-triangle');
  }

  private renderPin(
    container: Selection<SVGGElement, unknown, null, undefined>,
    x: number,
    y: number,
    height: number
  ): Selection<SVGGElement, unknown, null, undefined> {
    // Render a pin as a group containing a line and a circle
    const group = container
      .append('g')
      .attr('class', 'annotation-pin');

    group.append('line')
      .attr('x1', x)
      .attr('y1', y)
      .attr('x2', x)
      .attr('y2', y - height)
      .attr('stroke', 'black')
      .attr('class', 'annotation-pin-line');

    group.append('circle')
      .attr('cx', x)
      .attr('cy', y - height)
      .attr('r', 3)
      .attr('class', 'annotation-pin-head');

    return group;
  }

  private renderAnnotationLabel(
    container: Selection<SVGGElement, unknown, null, undefined>,
    annotation: AnnotationData,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    // Check if label should be shown (default to 'hover')
    const showLabel = this.labelModeOf(annotation);
    if (!annotation.label) {
      return;
    }

    // Make sure the group is displayed while rendering, so that the text can be measured.
    // The final visibility is set by applyLabelVisibility() in renderAllLabels().
    container.style('display', '');

    // Calculate label position (default to 'above')
    const labelPosition = annotation.labelPosition || 'above';
    let labelX: number;
    let labelY: number;
    let textAnchor: string = 'middle';

    if (annotation.type === 'circle' || annotation.type === 'triangle' || annotation.type === 'pin') {
      // For point annotations, position relative to the point
      labelX = x;
      if (labelPosition === 'above') {
        if (annotation.type === 'pin') {
          // Pins extend upward, so label should be above the pin head
          labelY = y - height - 8; // Above the pin head
        } else {
          labelY = y - height / 2 - 2; // Above the shape
        }
      } else {
        labelY = y; // Center of the shape
      }
    } else {
      // For box and arrow annotations, position relative to the shape
      labelX = x + width / 2; // Center horizontally
      if (labelPosition === 'above') {
        labelY = y - height / 2 - 8; // Above the shape
      } else {
        labelY = y; // Center of the shape
      }
    }

    // Create the text element first to measure its dimensions
    const labelElement = container
      .append('text')
      .attr('x', labelX)
      .attr('y', labelY)
      .attr('dy', '0.35em') // Vertically center text
      .attr('text-anchor', textAnchor)
      .attr('class', 'annotation-label')
      .attr('data-annotation-id', annotation.id)
      .attr('data-show-label', showLabel)
      .style('fill', 'currentColor') // Use currentColor to inherit from CSS color property
      .text(annotation.label);

    // Only add background for (possibly) hover labels - it will be shown/hidden based on hover state.
    // Centered labels don't need one, since the annotation's shape is behind them.
    if ((showLabel === 'hover' || showLabel === 'auto') && labelPosition !== 'center') {
      // Get text dimensions to create background
      const textNode = labelElement.node() as SVGTextElement;
      if (textNode && typeof textNode.getBBox === 'function') {
        try {
          const bbox = textNode.getBBox();
          const padding = 0;
          
          // Insert background rectangle before the text
          const background = container
            .insert('rect', 'text')
            .attr('x', bbox.x - padding)
            .attr('y', bbox.y - padding)
            .attr('width', bbox.width + padding * 2)
            .attr('height', bbox.height + padding * 2)
            .attr('rx', 2)
            .attr('ry', 2)
            .attr('class', 'annotation-label-background')
            .style('fill', 'white')
            .style('stroke', 'none') // Don't inherit stroke from annotation classes on the group
            .style('opacity', '0.8');
          
          // Initially hide the background - it will only show on actual hover
          background.style('display', 'none');
        } catch (error) {
          // If getBBox fails, continue without background
        }
      }
    }
  }

  // Mark each 'auto' label with whether it fits, i.e. doesn't overlap any other
  // 'always' or 'auto' label. Expects all label groups to be displayed.
  private updateAutoLabelFits<D extends { trackY: number }>(
    labelGroups: Selection<SVGGElement, D, SVGGElement, unknown>
  ): void {
    const minGap = 4; // Minimum horizontal space between labels (px)

    // Measure all labels first, before changing anything, to avoid repeated layout
    const boxes: Array<{ label: SVGTextElement; auto: boolean; x1: number; x2: number; y1: number; y2: number }> = [];
    labelGroups.each(function(d) {
      const label = this.querySelector<SVGTextElement>('.annotation-label');
      const showLabel = label?.getAttribute('data-show-label');
      if (!label || (showLabel !== 'always' && showLabel !== 'auto')) return;
      try {
        const bbox = label.getBBox();
        boxes.push({
          label,
          auto: showLabel === 'auto',
          x1: bbox.x,
          x2: bbox.x + bbox.width + minGap,
          y1: d.trackY + bbox.y,
          y2: d.trackY + bbox.y + bbox.height
        });
      } catch (error) {
        // getBBox not available (e.g. in tests): treat the label as fitting
        if (showLabel === 'auto') label.setAttribute('data-fits', 'true');
      }
    });

    // Sweep from left to right, comparing each label only to the ones that start before it ends
    boxes.sort((a, b) => a.x1 - b.x1);
    const overlapping = new Set<SVGTextElement>();
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length && boxes[j].x1 < boxes[i].x2; j++) {
        if (boxes[j].y1 < boxes[i].y2 && boxes[i].y1 < boxes[j].y2) {
          overlapping.add(boxes[i].label);
          overlapping.add(boxes[j].label);
        }
      }
    }

    for (const box of boxes) {
      if (box.auto) box.label.setAttribute('data-fits', String(!overlapping.has(box.label)));
    }
  }

  private renderAllLabels(
    labelsData: Array<{ annotation: AnnotationData; trackData: TrackData; x: number; y: number; width: number; height: number; trackY: number }>,
    xScale: ScaleLinear<number, number>
  ): void {
    // Create or select a labels layer that renders on top of everything
    let labelsLayer = this.clippedChart.select<SVGGElement>('.annotation-labels-layer');
    if (labelsLayer.empty()) {
      labelsLayer = this.clippedChart
        .append('g')
        .attr('class', 'annotation-labels-layer');
    }

    // Bind label data
    const labelGroups = labelsLayer
      .selectAll<SVGGElement, typeof labelsData[0]>('.annotation-label-group')
      .data(labelsData, (d) => d.annotation.id)
      .join(
        (enter) => enter.append('g'),
        (update) => update,
        (exit) => exit.remove()
      )
      .attr('class', (d) => `annotation-label-group ${d.annotation.classes.join(' ')}`)
      .attr('data-annotation-id', (d) => d.annotation.id)
      .attr('transform', (d) => `translate(0, ${d.trackY})`)
      .style('pointer-events', 'none');

    // Clear and re-render each label group
    const self = this;
    labelGroups.each(function(d) {
      const group = d3.select(this);
      group.selectAll('*').remove();
      self.renderAnnotationLabel(group, d.annotation, d.x, d.y, d.width, d.height);
    });

    this.updateAutoLabelFits(labelGroups);
    labelGroups.each((_, i, nodes) => this.applyLabelVisibility(d3.select(nodes[i])));
  }

  private showTooltip(event: MouseEvent, annotation: AnnotationData, trackData: TrackData): void {
    // Use custom tooltip content if provided, otherwise use default format
    const tooltipContent = annotation.tooltip !== undefined 
      ? annotation.tooltip
      : `<strong>${annotation.label}</strong><br/>Start: ${annotation.start}<br/>End: ${annotation.end}<br/>Track: ${trackData.label}`;

    this.tooltip
      .style('display', 'block')
      .style('left', `${event.pageX + 10}px`)
      .style('top', `${event.pageY - 10}px`)
      .html(tooltipContent);
  }

  private hideTooltip(): void {
    this.tooltip.style('display', 'none');
  }

  // Calculate required left margin based on track label lengths
  private calculateRequiredLeftMargin(): number {
    // If track labels are hidden, use the original minimal margin
    if (!this.showTrackLabels) {
      return this.originalLeftMargin;
    }

    if (this.data.tracks.length === 0) {
      return this.originalLeftMargin;
    }

    // Create a temporary text element to measure text width
    const tempText = this.svg
      .append('text')
      .attr('class', 'track-label') // Use same class as track labels for consistent measurement
      .style('visibility', 'hidden');

    let maxWidth = 0;
    this.data.tracks.forEach(track => {
      // The label of a reversed track has an icon after it
      const iconWidth = this.trackPlacements.get(track.id)?.reversed
        ? TrackViewer.REVERSED_ICON_SIZE + TrackViewer.REVERSED_ICON_GAP
        : 0;
      maxWidth = Math.max(maxWidth, iconWidth + this.measureLabel(tempText, track.label));
    });

    // Remove the temporary text element
    tempText.remove();

    // Add some padding (10px for spacing from edge + 10px for spacing from chart)
    return Math.max(this.originalLeftMargin, maxWidth + 20);
  }

  // The width of a track label, in a hidden text element of the labels' class
  private measureLabel(tempText: Selection<SVGTextElement, unknown, null, undefined>, label: string): number {
    tempText.text(label);
    const textNode = tempText.node() as SVGTextElement;
    // Fallback for environments where getBBox is not available (like jsdom): about 8px per character
    if (textNode && typeof textNode.getBBox === 'function') {
      try {
        return textNode.getBBox().width;
      } catch (error) {
        return label.length * 8;
      }
    }
    return label.length * 8;
  }

  private updateMarginAndLayout(): void {
    const newLeftMargin = this.calculateRequiredLeftMargin();
    
    // Only update if margin has changed significantly
    if (Math.abs(this.config.margin.left - newLeftMargin) > 5) {
      this.config.margin.left = newLeftMargin;
      this.updateChartWidth();
    }
  }

  // Public API methods
  public setData(data: TrackViewerData): void {
    this.trackExtents.clear();
    this.sourceTracks = [...data.tracks];
    this.data = {
      tracks: orderTracks(this.sourceTracks, this.trackOrder),
      annotations: data.annotations,
      primitives: data.primitives || []
    };
    this.createTrackGroups();
    this.updateMarginAndLayout();
    this.drawTracks();
  }

  public addTrack(track: TrackData, annotations?: AnnotationData[], primitives?: DrawingPrimitive[]): void {
    this.trackExtents.clear();
    this.sourceTracks.push(track);
    this.data.tracks = orderTracks(this.sourceTracks, this.trackOrder);
    if (annotations) {
      this.data.annotations.push(...annotations);
    }
    if (primitives) {
      if (!this.data.primitives) {
        this.data.primitives = [];
      }
      this.data.primitives.push(...primitives);
    }
    this.createTrackGroups();
    this.updateMarginAndLayout();
    this.drawTracks();
  }

  public removeTrack(trackId: string): void {
    this.trackExtents.clear();
    this.sourceTracks = this.sourceTracks.filter(track => track.id !== trackId);
    this.data.tracks = this.data.tracks.filter(track => track.id !== trackId);
    this.data.annotations = this.data.annotations.filter(annotation => annotation.trackId !== trackId);
    this.data.primitives = (this.data.primitives || []).filter(primitive => primitive.trackId !== trackId);
    this.createTrackGroups();
    this.updateMarginAndLayout();
    this.drawTracks();
  }

  public addAnnotation(annotation: AnnotationData): void {
    this.trackExtents.clear();
    this.data.annotations.push(annotation);
    this.drawTracks();
  }

  public removeAnnotation(annotationId: string): void {
    this.trackExtents.clear();
    this.data.annotations = this.data.annotations.filter(annotation => annotation.id !== annotationId);
    this.drawTracks();
  }

  public addPrimitive(primitive: DrawingPrimitive): void {
    this.trackExtents.clear();
    if (!this.data.primitives) {
      this.data.primitives = [];
    }
    this.data.primitives.push(primitive);
    this.drawTracks();
  }

  public removePrimitive(primitiveId: string): void {
    this.trackExtents.clear();
    if (this.data.primitives) {
      this.data.primitives = this.data.primitives.filter(primitive => primitive.id !== primitiveId);
      this.drawTracks();
    }
  }

  // Mark the label of one track as selected, or of none
  public setSelectedTrack(trackId: string | null): void {
    this.selectedTrackId = trackId;
    this.labelGroups?.classed('selected', (d: TrackData) => d.id === trackId);
  }

  // Show the labels of a track's annotations in a mode, or as the annotations ask with null
  public setTrackLabelMode(trackId: string, mode: TrackLabelMode | null): void {
    if (mode === null) this.trackLabelModes.delete(trackId);
    else this.trackLabelModes.set(trackId, mode);
    this.drawTracks();
    this.config.onTrackLabelModesChange(this.getTrackLabelModes());
  }

  public getTrackLabelModes(): Record<string, TrackLabelMode> {
    return Object.fromEntries(this.trackLabelModes);
  }

  // Shift or reverse a track, or place it as given with null
  public setTrackPlacement(trackId: string, placement: TrackPlacement | null): void {
    this.placeTrack(trackId, placement);
    this.drawTracks();
    this.config.onTrackPlacementsChange(this.getTrackPlacements());
  }

  // Place all tracks anew, as shifted and reversed elsewhere; tracks left out are placed as given
  public setTrackPlacements(placements: Record<string, TrackPlacement>): void {
    this.trackPlacements = TrackViewer.placementMap(placements);
    this.markPlacedLabels();
    this.updateMarginAndLayout();
    this.drawTracks();
  }

  public getTrackPlacements(): Record<string, TrackPlacement> {
    return Object.fromEntries([...this.trackPlacements].map(([id, placement]) => [id, { ...placement }]));
  }

  private resetTrackPlacements(): void {
    this.setTrackPlacements({});
    this.config.onTrackPlacementsChange({});
  }

  // Move a shown track up (-1) or down (1) past the shown tracks next to it
  public moveTrack(trackId: string, offset: number): void {
    const shown = this.getShownTracks();
    const from = shown.findIndex(track => track.id === trackId);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= shown.length) return;
    const ids = this.data.tracks.map(track => track.id).filter(id => id !== trackId);
    const neighbour = ids.indexOf(shown[to].id);
    ids.splice(offset < 0 ? neighbour : neighbour + 1, 0, trackId);
    this.applyTrackOrder(ids);
  }

  // Put the tracks in an order of ids, or in the given order again with an empty one
  public setTrackOrder(order: string[]): void {
    if (order.length === 0) {
      this.trackOrder = [];
      this.data.tracks = [...this.sourceTracks];
      this.applyTrackLayout(true);
      this.drawTracks();
      this.config.onTrackOrderChange([]);
      return;
    }
    this.trackOrder = [];
    this.applyTrackOrder(orderTracks(this.sourceTracks, order).map(track => track.id));
  }

  public getTrackOrder(): string[] {
    return this.data.tracks.map(track => track.id);
  }

  // Hide the tracks without annotations in the visible domain, or show all tracks again
  public setHideEmptyTracks(hide: boolean): void {
    if (hide === this.hideEmptyTracks) {
      return;
    }
    this.hideEmptyTracks = hide;
    this.drawTracks();
  }

  public getHideEmptyTracks(): boolean {
    return this.hideEmptyTracks;
  }

  public updateDomain(domain: [number, number]): void {
    this.config.domain = domain;
    this.x.domain(domain);
    this.drawTracks();
  }

  // Change the domain, e.g. as tracks are shifted beyond it, while showing the same range
  // as before, as far as it is in the new domain
  public setDomain(domain: [number, number]): void {
    const shown = this.getCurrentDomain();
    this.config.domain = domain;
    this.x.domain(domain);
    this.zoomTarget = null;
    this.svg.call(this.zoom.transform, this.transformForDomain(shown));
  }

  public zoomTo(start: number, end: number, duration: number = 750): void {
    this.animateToDomain([start, end], duration);
  }

  public resetZoom(duration: number = 750): void {
    // The unzoomed scale's domain is the whole domain
    this.animateToDomain(this.x.domain() as [number, number], duration);
  }

  // The transform that shows the given domain range across the chart, centered on it, within
  // the zoom extent (zooming to a tiny range would exceed it). It depends on the chart width.
  private transformForDomain([start, end]: [number, number]): ZoomTransform {
    const chartWidth = this.config.width - this.config.margin.left - this.config.margin.right;
    const [minScale, maxScale] = this.zoom.scaleExtent();
    const scale = Math.max(minScale, Math.min(maxScale, chartWidth / (this.x(end) - this.x(start))));
    const translate = chartWidth / 2 - (this.x(start) + this.x(end)) / 2 * scale;
    return d3.zoomIdentity.translate(translate, 0).scale(scale);
  }

  // Show a domain range, in a transition when a duration is given. The target of a running
  // transition is kept, so a resize, which interrupts it, can continue it to the same range.
  private animateToDomain(domain: [number, number], duration: number): void {
    const transform = this.transformForDomain(domain);
    if (duration <= 0) {
      this.zoomTarget = null;
      this.svg.call(this.zoom.transform, transform);
      return;
    }

    const target = { domain, endTime: Date.now() + duration };
    this.zoomTarget = target;
    // Done, or stopped by the user zooming or by another transition: nothing to continue.
    // Only this transition's own target is forgotten, not that of one that replaced it.
    const forget = () => {
      if (this.zoomTarget === target) this.zoomTarget = null;
    };
    // d3 zooms out, pans and zooms in along a smooth path. The default cubic easing peaks
    // at 3x the average speed mid-transition, which makes the panning in the middle rush;
    // sine easing peaks at ~1.6x, spreading the pan more evenly over the transition.
    this.svg
      .transition()
      .duration(duration)
      .ease(d3.easeSinInOut)
      .call(this.zoom.transform, transform)
      .on('end.target interrupt.target', forget);
  }

  public destroy(): void {
    // Disconnect ResizeObserver if it was set up
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    
    // Destroy context menu UI
    this.contextMenuController?.destroy();

    // Remove UI elements
    this.tooltip.remove();
    this.svg.remove();
  }

  public getConfig(): Required<TrackViewerConfig> {
    return { ...this.config };
  }

  public getData(): TrackViewerData {
    return {
      tracks: [...this.data.tracks],
      annotations: [...this.data.annotations],
      primitives: this.data.primitives ? [...this.data.primitives] : []
    };
  }

  public getCurrentDomain(): [number, number] {
    const xz = this.currentTransform.rescaleX(this.x);
    const range = xz.range();
    return [xz.invert(range[0]), xz.invert(range[1])];
  }

  public resize(): void {
    // Only resize if this instance was created with responsive width
    if (!this.isResponsiveWidth) {
      return;
    }

    const newWidth = this.calculateResponsiveWidth();
    
    // Only update if the width has changed significantly
    if (Math.abs(this.config.width - newWidth) > 10) {
      this.config.width = newWidth;
      this.svg.attr('width', newWidth);
      this.updateChartWidth();
    }
  }
}
