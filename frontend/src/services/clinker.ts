// Compares the items of the multi view with clinker, on the backend: their genes, with
// their protein sequences, are fetched from each item's own source, so items of records
// loaded in the browser can be compared too, and sent to /api/clinker, which answers
// with clinker's page of the comparison. Part of the app only, not of the web components.
import axios from 'axios'
import type { Feature } from './dataProviders/types'
import type { MultiViewItem, MultiViewProvider } from './searchNavigation'
import { featureLabel } from './multiView'
import { parseLocation } from '@/utils/location'

/** Most items compared at once, as the backend allows. */
export const MAX_CLINKER_ITEMS = 25

/** The names clinker can label genes by, of the qualifiers a gene has. */
const NAME_QUALIFIERS = ['locus_tag', 'gene', 'protein_id', 'product']

export interface ClinkerGene {
  label: string
  /** Names to label the gene by, by kind; clinker offers them in its controls. */
  names: Record<string, string>
  /** In the record, 0-based and end exclusive. */
  start: number
  end: number
  strand: 1 | -1 | null
  translation: string
}

export interface ClinkerCluster {
  name: string
  loci: { name: string; start: number; end: number; genes: ClinkerGene[] }[]
}

/** The items that could not be compared, with why. */
export interface ClinkerFailure {
  label: string
  error: string
}

/**
 * An item as a clinker cluster of one locus: its genes, cut at the item's edges as in the
 * multi view. Genes without a protein sequence are drawn, but not linked.
 */
export function clinkerCluster(item: MultiViewItem, features: Feature[]): ClinkerCluster {
  const genes: ClinkerGene[] = []
  features.forEach(feature => {
    if (feature.type !== 'CDS') return
    const location = parseLocation(feature.location)
    if (!location) return
    const start = Math.max(location.start, item.start)
    const end = Math.min(location.end, item.end)
    if (end <= start) return
    const qualifiers = feature.qualifiers || {}
    const names: Record<string, string> = {}
    NAME_QUALIFIERS.forEach(name => {
      const value = qualifiers[name]?.[0]
      if (typeof value === 'string' && value) names[name] = value
    })
    const translation = qualifiers.translation?.[0]
    genes.push({
      label: featureLabel(feature),
      names,
      start,
      end,
      strand: location.strand === '+' ? 1 : location.strand === '-' ? -1 : null,
      translation: typeof translation === 'string' ? translation : ''
    })
  })
  return { name: item.label, loci: [{ name: item.recordId, start: item.start, end: item.end, genes }] }
}

/**
 * The items as clinker clusters, in their order, with their genes fetched from each item's
 * source; items whose record could not be loaded are left out and given as failures.
 */
export async function clinkerClusters(
  items: MultiViewItem[],
  defaultProvider: MultiViewProvider | null = null
): Promise<{ clusters: ClinkerCluster[]; failures: ClinkerFailure[] }> {
  const bySource = new Map<MultiViewProvider, MultiViewItem[]>()
  items.forEach(item => {
    const provider = item.provider ?? defaultProvider
    if (!provider) throw new Error(`No source for ${item.label}`)
    if (!bySource.has(provider)) bySource.set(provider, [])
    bySource.get(provider)!.push(item)
  })

  const results = new Map<MultiViewItem, ClinkerCluster | ClinkerFailure>()
  await Promise.all([...bySource].map(async ([provider, sourceItems]) => {
    const ranges = await provider.getFeaturesInRanges(sourceItems, { types: ['CDS'] })
    sourceItems.forEach((item, index) => {
      const range = ranges[index]
      results.set(item, range?.error
        ? { label: item.label, error: range.error }
        : clinkerCluster(item, range?.features ?? []))
    })
  }))

  const clusters: ClinkerCluster[] = []
  const failures: ClinkerFailure[] = []
  items.forEach(item => {
    const result = results.get(item)!
    if ('loci' in result) clusters.push(result)
    else failures.push(result)
  })
  return { clusters, failures }
}

/** clinker's page of the comparison of the clusters, as HTML. */
export async function runClinker(clusters: ClinkerCluster[], options: { identity?: number; baseURL?: string } = {}): Promise<string> {
  try {
    const response = await axios.post<string>('/api/clinker', {
      clusters,
      ...(options.identity != null ? { identity: options.identity } : {})
    }, { baseURL: options.baseURL ?? '', responseType: 'text' })
    return response.data
  } catch (error: any) {
    // Errors come as JSON, read as text
    const data = error?.response?.data
    let message = error?.message || 'clinker failed'
    try {
      message = (typeof data === 'string' ? JSON.parse(data) : data)?.error || message
    } catch {
      // Not JSON: the status message then
    }
    throw new Error(message)
  }
}
