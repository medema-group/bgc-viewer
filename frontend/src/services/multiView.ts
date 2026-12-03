// Tracks of the multi view: one per selected region or protocluster, each shifted to
// start at position 0, so items from different records line up at their starts. A track
// shows the item's genes, or its genes in grey with their Pfam domains on top. The user
// can shift tracks further and reverse them (see TrackPlacement), by item key.
import type { AnnotationData, DrawingPrimitive, TrackData, TrackPlacement, TrackViewerData } from '@/TrackViewer'
import type { Feature, PfamColorMap } from './dataProviders/types'
import type { MultiViewItem } from './searchNavigation'
import { parseLocation } from '@/utils/location'

/** What the tracks show: the genes, or the genes with their Pfam domains. */
export type MultiViewMode = 'genes' | 'domains'

/** The feature types each mode shows. */
export const MULTI_VIEW_FEATURE_TYPES: Record<MultiViewMode, string[]> = {
  genes: ['CDS'],
  domains: ['CDS', 'PFAM_domain']
}

/** The genes under domains are grey, so the domains stand out. */
export const MUTED_GENE_FILL = '#e0e0e0'
export const MUTED_GENE_STROKE = '#9e9e9e'
/** The colour of domains the colour map has none for. */
export const DEFAULT_DOMAIN_COLOR = '#000000'

/** Qualifiers the multi view does not need, left out of the fetched features. */
export const MULTI_VIEW_EXCLUDED_QUALIFIERS = ['translation']

/** Identifies the range an item's features are fetched for, so items of one range share them. */
export const rangeKey = (item: Pick<MultiViewItem, 'entryId' | 'start' | 'end'>) =>
  `${item.entryId}:${item.start}-${item.end}`

export const itemLength = (item: MultiViewItem) => item.end - item.start

/** How the user placed the tracks of compared items, by item key. */
export type MultiViewPlacements = Record<string, TrackPlacement>

/** Whether a saved value is a track placement, of a shift, a reversal or both. */
export function isTrackPlacement(value: unknown): value is TrackPlacement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { offset, reversed } = value as Record<string, unknown>
  return (offset === undefined || (typeof offset === 'number' && Number.isFinite(offset)))
    && (reversed === undefined || typeof reversed === 'boolean')
}

/** The placements of a saved value that are track placements. */
export function parseMultiViewPlacements(value: unknown): MultiViewPlacements {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, placement]) => isTrackPlacement(placement)))
}

/**
 * The extent the items span as placed: from 0 to the end of the longest item, and further
 * where tracks were shifted beyond.
 */
export function placedExtent(items: MultiViewItem[], placements: MultiViewPlacements = {}): [number, number] {
  let low = 0
  let high = 1
  items.forEach(item => {
    const offset = placements[item.key]?.offset ?? 0
    low = Math.min(low, offset)
    high = Math.max(high, offset + itemLength(item))
  })
  return [low, high]
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/** A gene's name: its locus tag, gene name or product, as in the region viewer. */
export function featureLabel(feature: Feature): string {
  const qualifiers = feature.qualifiers || {}
  return qualifiers.locus_tag?.[0]
    || qualifiers.gene?.[0]
    || qualifiers.product?.[0]
    || feature.type
}

/** A Pfam domain's accession without its version, e.g. 'PF00457', as the colour map has them. */
export function pfamAccession(feature: Feature): string | null {
  const qualifiers = feature.qualifiers || {}
  const id = qualifiers.db_xref?.find((ref: string) => /^(PFAM:)?PF\d+/.test(ref))?.replace('PFAM:', '')
    || qualifiers.inference?.[0]?.match(/PFAM:([^,\s]+)/)?.[1]
    || qualifiers.note?.[0]?.match(/PF\d+/)?.[0]
  return id ? id.split('.')[0] : null
}

// A feature's place in its item: shifted to start at 0, and cut at the item's edges.
// Null for features outside the item.
function placeInItem(item: MultiViewItem, feature: Feature) {
  const location = parseLocation(feature.location)
  if (!location) return null
  const start = Math.max(location.start, item.start) - item.start
  const end = Math.min(location.end, item.end) - item.start
  if (end <= start) return null
  return { location, start, end }
}

const positionText = (item: MultiViewItem, location: { start: number; end: number; strand?: string | null }) =>
  `${(location.start + 1).toLocaleString()}–${location.end.toLocaleString()}${location.strand ? ` (${location.strand})` : ''} in ${escapeHtml(item.recordId)}`

function cdsAnnotation(item: MultiViewItem, trackId: string, feature: Feature, index: number, muted: boolean): AnnotationData | null {
  const place = placeInItem(item, feature)
  if (!place) return null
  const { location, start, end } = place

  const label = featureLabel(feature)
  const product = feature.qualifiers?.product?.[0]
  return {
    id: `${trackId}:cds:${index}`,
    trackId,
    type: 'arrow',
    // Grey genes leave out their kind's class, whose colour would show through otherwise
    classes: muted ? ['feature-cds'] : ['feature-cds', `gene-type-${feature.qualifiers?.gene_kind?.[0] || 'other'}`],
    label,
    start,
    end,
    direction: location.strand === '+' ? 'right' : location.strand === '-' ? 'left' : undefined,
    ...(muted ? { fill: MUTED_GENE_FILL, stroke: MUTED_GENE_STROKE } : { stroke: 'black' }),
    tooltip: [
      `<strong>${escapeHtml(label)}</strong>`,
      ...(product && product !== label ? [escapeHtml(product)] : []),
      escapeHtml(item.label),
      positionText(item, location)
    ].join('<br/>'),
    data: feature
  }
}

function domainAnnotation(
  item: MultiViewItem,
  trackId: string,
  feature: Feature,
  index: number,
  colors: PfamColorMap
): AnnotationData | null {
  const place = placeInItem(item, feature)
  if (!place) return null
  const { location, start, end } = place

  const qualifiers = feature.qualifiers || {}
  const accession = pfamAccession(feature)
  const name = qualifiers.aSDomain?.[0] || accession || 'Pfam domain'
  const description = qualifiers.description?.[0]
  const color = (accession && colors[accession]) || DEFAULT_DOMAIN_COLOR
  return {
    id: `${trackId}:pfam:${index}`,
    trackId,
    type: 'box',
    classes: ['feature-pfam'],
    label: name,
    start,
    end,
    // As high as the gene arrows' bodies, which are half the track high, less a pixel
    // above and below, so the gene's outline shows around the domain
    heightFraction: 0.5,
    heightInset: 2,
    fill: color,
    stroke: color,
    tooltip: [
      `<strong>${escapeHtml(name)}</strong>${accession ? ` (${escapeHtml(accession)})` : ''}`,
      ...(description ? [escapeHtml(description)] : []),
      ...(qualifiers.locus_tag?.[0] ? [`in ${escapeHtml(qualifiers.locus_tag[0])}`] : []),
      ...(qualifiers.evalue?.[0] ? [`E-value ${escapeHtml(qualifiers.evalue[0])}`] : []),
      escapeHtml(item.label),
      positionText(item, location)
    ].join('<br/>'),
    data: feature
  }
}

export interface MultiViewOptions {
  mode?: MultiViewMode
  /** Colours of Pfam domains by accession. */
  pfamColors?: PfamColorMap
}

/**
 * The tracks, annotations and baselines of the items, in their order. An item whose
 * features are not loaded (yet) gets its track and baseline without genes.
 */
export function buildMultiViewData(
  items: MultiViewItem[],
  featuresOf: (item: MultiViewItem) => Feature[] | undefined,
  { mode = 'genes', pfamColors = {} }: MultiViewOptions = {}
): TrackViewerData {
  const withDomains = mode === 'domains'
  const tracks: TrackData[] = []
  const annotations: AnnotationData[] = []
  const primitives: DrawingPrimitive[] = []

  items.forEach(item => {
    const trackId = item.key
    // Reversed, a track is mirrored in the item's extent, whether its genes are there yet or not
    tracks.push({ id: trackId, label: item.label, extent: [0, itemLength(item)] })
    primitives.push({
      id: `${trackId}:baseline`,
      trackId,
      type: 'horizontal-line',
      class: 'cds-baseline',
      start: 0,
      end: itemLength(item),
      fy: 0.5,
      stroke: 'black',
      opacity: 1
    })
    const features = featuresOf(item) ?? []
    // The domains come after the genes, so they are drawn on top of them
    features.forEach((feature, index) => {
      if (feature.type !== 'CDS') return
      const annotation = cdsAnnotation(item, trackId, feature, index, withDomains)
      if (annotation) annotations.push(annotation)
    })
    if (withDomains) {
      features.forEach((feature, index) => {
        if (feature.type !== 'PFAM_domain') return
        const annotation = domainAnnotation(item, trackId, feature, index, pfamColors)
        if (annotation) annotations.push(annotation)
      })
    }
  })

  return { tracks, annotations, primitives }
}
