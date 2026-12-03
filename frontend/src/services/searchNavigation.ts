import type {
  FeatureRangeProvider,
  PfamColorMap,
  ProtoclusterSearchHit,
  RecordSearchHit,
  RegionSearchHit,
  SearchLevel
} from './dataProviders/types'

export type SearchHit = RegionSearchHit | RecordSearchHit | ProtoclusterSearchHit

export interface SearchHitRecord {
  entryId: string
  recordId: string
  filename: string
}

/** The region a hit opens: its own, or a protocluster's parent region; none for a record. */
export function regionIdFromHit(level: SearchLevel, hit: SearchHit): string {
  if (level === 'record') return ''

  return `region_${(hit as RegionSearchHit).fields.region}`
}

/** The protocluster a protocluster hit zooms to; null at the other levels. */
export function protoclusterNumberFromHit(level: SearchLevel, hit: SearchHit): number | null {
  if (level !== 'protocluster') return null

  return (hit as ProtoclusterSearchHit).fields.protocluster_number
}

export function recordSelectionFromHit(level: SearchLevel, hit: SearchHit): SearchHitRecord {
  const identity = level === 'record'
    ? (hit as RecordSearchHit)
    : (hit as RegionSearchHit).fields

  return {
    entryId: `${identity.output_file}:${identity.record}`,
    recordId: identity.record,
    filename: identity.output_file
  }
}

/** Whether hits of a level can be selected together and compared in the viewer. */
export function canMultiSelect(level: SearchLevel): boolean {
  return level === 'region' || level === 'protocluster'
}

/** What the features of compared items come from, and the colours of their domains. */
export type MultiViewProvider = FeatureRangeProvider & { getPfamColorMap?: () => Promise<PfamColorMap> }

/** A region or protocluster shown as one track among others, from position 0. */
export interface MultiViewItem {
  /** Unique among the items: the source, record, region and protocluster. */
  key: string
  entryId: string
  recordId: string
  filename: string
  /** Short track label, like "NC_003888.3 r12" or "NC_003888.3 r12 pc3". */
  label: string
  /** The extent in the record, 0-based and end exclusive. */
  start: number
  end: number
  /** The region, or a protocluster's parent region, to show the item in its record. */
  regionId: string
  /** The protocluster's number; null for a region. */
  protoclusterNumber: number | null
  /** Where the item's record comes from; the viewer's provider when left out. */
  provider?: MultiViewProvider
}

/** The item a region or protocluster hit is shown as; null for a record hit or a hit without an extent. */
export function multiViewItemFromHit(level: SearchLevel, hit: SearchHit): MultiViewItem | null {
  if (!canMultiSelect(level)) return null
  const fields = (hit as RegionSearchHit).fields
  if (fields.start == null || fields.end == null) return null

  const protocluster = protoclusterNumberFromHit(level, hit)
  const { entryId, recordId, filename } = recordSelectionFromHit(level, hit)
  const part = protocluster == null ? `r${fields.region}` : `r${fields.region} pc${protocluster}`
  return {
    key: `${entryId}:${part}`,
    entryId,
    recordId,
    filename,
    label: `${recordId} ${part}`,
    start: fields.start,
    end: fields.end,
    regionId: regionIdFromHit(level, hit),
    protoclusterNumber: protocluster
  }
}
