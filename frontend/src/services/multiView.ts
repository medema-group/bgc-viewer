// Tracks of the multi view: one per selected region or protocluster, each shifted to
// start at position 0, so items from different records line up at their starts.
import type { AnnotationData, DrawingPrimitive, TrackData, TrackViewerData } from '@/TrackViewer'
import type { Feature } from './dataProviders/types'
import type { MultiViewItem } from './searchNavigation'
import { parseLocation } from '@/utils/location'

/** The feature types the multi view shows. */
export const MULTI_VIEW_FEATURE_TYPES = ['CDS']

/** Qualifiers the multi view does not need, left out of the fetched features. */
export const MULTI_VIEW_EXCLUDED_QUALIFIERS = ['translation']

/** Identifies the range an item's features are fetched for, so items of one range share them. */
export const rangeKey = (item: Pick<MultiViewItem, 'entryId' | 'start' | 'end'>) =>
  `${item.entryId}:${item.start}-${item.end}`

export const itemLength = (item: MultiViewItem) => item.end - item.start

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

function cdsAnnotation(item: MultiViewItem, trackId: string, feature: Feature, index: number): AnnotationData | null {
  const location = parseLocation(feature.location)
  if (!location) return null

  // A gene that sticks out of the item is cut at its edges, which stay at 0 and its length
  const start = Math.max(location.start, item.start) - item.start
  const end = Math.min(location.end, item.end) - item.start
  if (end <= start) return null

  const label = featureLabel(feature)
  const product = feature.qualifiers?.product?.[0]
  const strand = location.strand ? ` (${location.strand})` : ''
  return {
    id: `${trackId}:cds:${index}`,
    trackId,
    type: 'arrow',
    classes: ['feature-cds', `gene-type-${feature.qualifiers?.gene_kind?.[0] || 'other'}`],
    label,
    start,
    end,
    direction: location.strand === '+' ? 'right' : location.strand === '-' ? 'left' : undefined,
    stroke: 'black',
    tooltip: [
      `<strong>${escapeHtml(label)}</strong>`,
      ...(product && product !== label ? [escapeHtml(product)] : []),
      escapeHtml(item.label),
      `${(location.start + 1).toLocaleString()}–${location.end.toLocaleString()}${strand} in ${escapeHtml(item.recordId)}`
    ].join('<br/>'),
    data: feature
  }
}

/**
 * The tracks, annotations and baselines of the items, in their order. An item whose
 * features are not loaded (yet) gets its track and baseline without genes.
 */
export function buildMultiViewData(
  items: MultiViewItem[],
  featuresOf: (item: MultiViewItem) => Feature[] | undefined
): TrackViewerData {
  const tracks: TrackData[] = []
  const annotations: AnnotationData[] = []
  const primitives: DrawingPrimitive[] = []

  items.forEach(item => {
    const trackId = item.key
    tracks.push({ id: trackId, label: item.label })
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
    ;(featuresOf(item) ?? []).forEach((feature, index) => {
      if (feature.type !== 'CDS') return
      const annotation = cdsAnnotation(item, trackId, feature, index)
      if (annotation) annotations.push(annotation)
    })
  })

  return { tracks, annotations, primitives }
}
