// External records, loaded beside the backend index: uploaded files and entries fetched from
// antiSMASH DB or MIBiG. Each source keeps its own files, so loading from one
// source leaves the records of the others in place. They are listed by record, by
// region, or by protocluster, which the records hold as features.
import { computed, markRaw, ref } from 'vue'
import { GenbankFileProvider, JSONFileProvider, type DataProvider } from '@/services/dataProviders'
import type { Feature, Region } from '@/services/dataProviders/types'
import { parseLocation } from '@/utils/location'
import type { MultiViewItem } from '@/services/searchNavigation'
import { EXTERNAL_SOURCES } from '@/services/externalSources'

/** The upload source; the other source keys are those of EXTERNAL_SOURCES. */
export const UPLOAD_SOURCE = 'upload'

/** A file as the loaders emit it. */
export interface LoadedFile {
  name: string
  type: string
  file: File
}

export interface ExternalRecord {
  /** Unique across sources, for list keys. */
  key: string
  source: string
  sourceLabel: string
  entryId: string
  recordId: string
  filename: string
  description: string
  regionCount: number
  featureCount: number
  regions: Region[]
  protoclusters: RecordProtocluster[]
  provider: DataProvider
}

/** A protocluster of a record, from its protocluster feature. */
export interface RecordProtocluster {
  number: number
  /** The region it lies in. */
  regionId: string
  regionNumber: number
  /** Its full location, 0-based and end exclusive. */
  start: number
  end: number
  product: string[]
}

/** A region of an external record, for the region-level list. */
export interface ExternalRegion {
  /** Unique across sources, for list keys. */
  key: string
  record: ExternalRecord
  regionId: string
  regionNumber: number
  /** The extent in the record, 0-based and end exclusive, if known. */
  start: number | null
  end: number | null
  length: number | null
  product: string[]
}

/** A protocluster of an external record, for the protocluster-level list; listed like a region. */
export interface ExternalProtocluster extends ExternalRegion {
  protoclusterNumber: number
  start: number
  end: number
  length: number
}

/** A region or protocluster of an external record: what can be compared. */
export type ExternalPart = ExternalRegion | ExternalProtocluster

export const isExternalProtocluster = (part: ExternalPart): part is ExternalProtocluster =>
  'protoclusterNumber' in part

export type ExternalLevel = 'protocluster' | 'region' | 'record'
const EXTERNAL_LEVELS: ExternalLevel[] = ['protocluster', 'region', 'record']

/** Where the selection among the external records is saved. */
export const EXTERNAL_SELECTION_STORAGE_KEY = 'bgc-viewer-external-selection'

/**
 * The selection among the external records as saved: the level they were listed at, and
 * the keys of the selected records, regions or protoclusters. Only uploads come back with the page, from
 * browser storage, so only their keys are saved.
 */
export interface SavedExternalSelection {
  level: ExternalLevel
  keys: string[]
}

/** Whether a record, region or protocluster key is that of an uploaded file. */
export const isUploadKey = (key: string) => key.startsWith(`${UPLOAD_SOURCE}/`)

/** The saved selection that can be restored, or null when the saved value is not one. */
export function parseSavedExternalSelection(value: unknown): SavedExternalSelection | null {
  const saved = value as Partial<SavedExternalSelection> | null
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.keys)) return null
  return {
    level: EXTERNAL_LEVELS.includes(saved.level as ExternalLevel) ? saved.level as ExternalLevel : 'region',
    keys: saved.keys.filter((key): key is string => typeof key === 'string' && isUploadKey(key))
  }
}

export function sourceLabel(source: string): string {
  if (source === UPLOAD_SOURCE) return 'Uploaded file'
  return (EXTERNAL_SOURCES as Record<string, { name: string }>)[source]?.name ?? source
}

async function providerFor(file: LoadedFile): Promise<DataProvider | null> {
  const provider = file.type === 'json'
    ? new JSONFileProvider()
    : file.type === 'genbank' ? new GenbankFileProvider() : null
  if (!provider) return null
  await provider.loadFromFile(file.file)
  // The parsed records are large and never edited, so Vue need not track them.
  return markRaw(provider)
}

/**
 * The protocluster features of a record, each placed in the region holding it, in order
 * of their numbers. Only records annotated by antiSMASH have them.
 */
export function protoclustersOf(features: Feature[], regions: Region[]): RecordProtocluster[] {
  const protoclusters: RecordProtocluster[] = []
  features.filter(feature => feature.type === 'protocluster').forEach((feature, index) => {
    const location = parseLocation(feature.location)
    if (!location) return
    const { start, end } = location
    const overlaps = (region: Region) => region.start != null && region.end != null
      && region.start < end && region.end > start
    const region = regions.find(region => overlaps(region) && region.start! <= start && end <= region.end!)
      ?? regions.find(overlaps)
    if (!region) return
    protoclusters.push({
      number: parseInt(feature.qualifiers?.protocluster_number?.[0]) || index + 1,
      regionId: region.id,
      regionNumber: region.region_number,
      start,
      end,
      product: feature.qualifiers?.product ?? []
    })
  })
  return protoclusters.sort((a, b) => a.number - b.number)
}

async function recordsOf(source: string, provider: DataProvider): Promise<ExternalRecord[]> {
  const { records } = await provider.searchRecords('', 1, Number.MAX_SAFE_INTEGER)
  return Promise.all(records.map(async record => {
    const entryId = record.entryId ?? record.recordId
    const { regions } = await provider.getRegions(entryId)
    const { features } = await provider.getRecordFeatures(entryId)
    return {
      key: `${source}/${entryId}`,
      source,
      sourceLabel: sourceLabel(source),
      entryId,
      recordId: record.recordId,
      filename: record.filename ?? '',
      description: record.recordInfo?.description ?? '',
      regionCount: record.regionCount ?? 0,
      featureCount: record.featureCount ?? 0,
      regions,
      protoclusters: protoclustersOf(features, regions),
      provider
    }
  }))
}

function regionsOf(record: ExternalRecord): ExternalRegion[] {
  return record.regions.map(region => ({
    key: `${record.key}#${region.id}`,
    record,
    regionId: region.id,
    regionNumber: region.region_number,
    start: region.start ?? null,
    end: region.end ?? null,
    length: region.start == null || region.end == null ? null : region.end - region.start,
    product: region.product
  }))
}

function protoclusterPartsOf(record: ExternalRecord): ExternalProtocluster[] {
  return record.protoclusters.map(protocluster => ({
    key: `${record.key}#pc${protocluster.number}`,
    record,
    regionId: protocluster.regionId,
    regionNumber: protocluster.regionNumber,
    protoclusterNumber: protocluster.number,
    start: protocluster.start,
    end: protocluster.end,
    length: protocluster.end - protocluster.start,
    product: protocluster.product
  }))
}

/** The protocluster a part is shown zoomed to in its record; null for a region. */
export const protoclusterNumberOf = (part: ExternalPart): number | null =>
  isExternalProtocluster(part) ? part.protoclusterNumber : null

/**
 * The item an external region or protocluster is compared as, with its record's
 * provider; null without an extent.
 */
export function multiViewItemFromExternalPart(part: ExternalPart): MultiViewItem | null {
  if (part.start == null || part.end == null) return null
  const { record } = part
  const protoclusterNumber = protoclusterNumberOf(part)
  const name = protoclusterNumber == null ? `r${part.regionNumber}` : `r${part.regionNumber} pc${protoclusterNumber}`
  return {
    key: part.key,
    entryId: record.entryId,
    recordId: record.recordId,
    filename: record.filename,
    label: `${record.recordId} ${name}`,
    start: part.start,
    end: part.end,
    regionId: part.regionId,
    protoclusterNumber,
    provider: record.provider
  }
}

export function useExternalRecords() {
  const bySource = ref<Record<string, ExternalRecord[]>>({})
  const loading = ref(0)
  const error = ref<string | null>(null)
  // The loaders send their whole file list on every change, so a file seen before
  // keeps its provider: it is not parsed again, and a viewer showing one of its
  // records, which tells external records apart by provider, stays open.
  const providers = new WeakMap<File, Promise<DataProvider | null>>()
  // Bumped by every change to a source, so a load that a newer one or a removal
  // overtook while it was parsing leaves the source as that change left it
  const generations = new Map<string, number>()
  const nextGeneration = (source: string) => {
    const generation = (generations.get(source) ?? 0) + 1
    generations.set(source, generation)
    return generation
  }

  function cachedProviderFor(file: LoadedFile): Promise<DataProvider | null> {
    let provider = providers.get(file.file)
    if (!provider) {
      provider = providerFor(file)
      providers.set(file.file, provider)
      // A file that failed to parse is tried again the next time it is sent
      provider.catch(() => providers.delete(file.file))
    }
    return provider
  }

  /** Every external record, uploads first, then the external sources in load order. */
  const records = computed(() => {
    const { [UPLOAD_SOURCE]: uploads = [], ...external } = bySource.value
    return [...uploads, ...Object.values(external).flat()]
  })

  /** The regions of every external record, in record order. */
  const regions = computed(() => records.value.flatMap(regionsOf))

  /** The protoclusters of every external record, in record order. */
  const protoclusters = computed(() => records.value.flatMap(protoclusterPartsOf))

  /**
   * Replace the files of one source and return its records; none when a newer
   * change to the source came first, as its result is then dropped.
   */
  async function setFiles(source: string, files: LoadedFile[]): Promise<ExternalRecord[]> {
    const generation = nextGeneration(source)
    const current = () => generations.get(source) === generation
    loading.value += 1
    error.value = null
    try {
      const loaded: ExternalRecord[] = []
      for (const file of files) {
        const provider = await cachedProviderFor(file)
        if (provider) loaded.push(...await recordsOf(source, provider))
      }
      if (!current()) return []
      const next = { ...bySource.value }
      if (loaded.length) next[source] = loaded
      else delete next[source]
      bySource.value = next
      return loaded
    } catch (err: any) {
      if (current()) error.value = `Could not read the loaded files: ${err?.message ?? err}`
      return []
    } finally {
      loading.value -= 1
    }
  }

  function removeSource(source: string) {
    nextGeneration(source)
    const { [source]: _removed, ...rest } = bySource.value
    bySource.value = rest
  }

  return {
    records,
    regions,
    protoclusters,
    loading: computed(() => loading.value > 0),
    error,
    setFiles,
    removeSource
  }
}

export type ExternalRecords = ReturnType<typeof useExternalRecords>
