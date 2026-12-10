import axios, { AxiosInstance } from 'axios'
import { 
  DataProvider, 
  RecordInfo, 
  RegionsResponse, 
  FeaturesResponse, 
  PfamColorMap,
  MiBIGEntriesResponse,
  TFBSHitsResponse,
  TTACodonsResponse,
  ResistanceFeaturesResponse,
  SearchLevel,
  SearchSchema,
  RegionSearchHit,
  RecordSearchHit,
  ProtoclusterSearchHit,
  SearchResponse,
  SearchCriteria,
  StructuredSearchOptions,
  FieldValuesResponse,
  FeatureRange,
  FeatureRangeOptions,
  FeatureRangeProvider,
  FeatureRangeResult
} from './types'
import { fetchPfamColorMap } from './colorMapUtils'

export interface BGCViewerAPIProviderOptions {
  baseURL?: string
  /** The client to make requests with, instead of a plain one for the baseURL. */
  client?: AxiosInstance
}

/**
 * Data provider that fetches data from the BGC Viewer API
 * This is the current backend API implementation
 */
export class BGCViewerAPIProvider extends DataProvider implements FeatureRangeProvider {
  private axiosInstance: AxiosInstance

  constructor(options: BGCViewerAPIProviderOptions = {}) {
    super()
    this.axiosInstance = options.client ?? axios.create({ baseURL: options.baseURL || '' })
  }

  /**
   * Load an entry into the backend session and get its metadata
   */
  async loadEntry(entryId: string): Promise<RecordInfo> {
    const response = await this.axiosInstance.post<{
      filename: string
      record_id: string
      file_metadata?: Record<string, string>
      record_info: {
        id: string
        description: string
        feature_count: number
      }
    }>('/api/load-entry', {
      id: entryId
    })
    
    return {
      entryId: entryId,
      recordId: response.data.record_id,
      filename: response.data.filename,
      fileMetadata: response.data.file_metadata,
      recordInfo: {
        description: response.data.record_info.description
      }
    }
  }

  /**
   * Get a list of available records
   */
  async getRecords(): Promise<RecordInfo[]> {
    // Records are listed through searchRecords() or found with search()
    throw new Error('getRecords() is not yet implemented in the API')
  }

  /**
   * List records from the backend record index.
   * The query is ignored: attribute search goes through search(),
   * which is backed by the Tantivy search index.
   * @param _query - Unused
   * @param page - Page number (default: 1)
   * @param perPage - Records per page (default: 20)
   */
  async searchRecords(_query: string, page: number = 1, perPage: number = 20): Promise<{
    records: RecordInfo[]
    total: number
    totalPages: number
    currentPage: number
  }> {
    const params = {
      page,
      per_page: perPage
    }

    const response = await this.axiosInstance.get<{
      entries: any[]
      total: number
      total_pages: number
      page: number
    }>('/api/database-entries', { params })
    
    // Map to RecordInfo format
    const records = response.data.entries.map(entry => ({
      recordId: entry.record_id,
      filename: entry.filename,
      recordInfo: {
        description: entry.description
      },
      // Include additional fields for display
      entryId: entry.id,  // Full entry ID in format "filename:recordId"
      organism: entry.organism,
      featureCount: entry.feature_count,
      regionCount: entry.region_count
    } as any))
    
    return {
      records,
      total: response.data.total,
      totalPages: response.data.total_pages,
      currentPage: response.data.page
    }
  }

  async search(
    level: 'region',
    criteria: SearchCriteria,
    options?: StructuredSearchOptions
  ): Promise<SearchResponse<RegionSearchHit>>
  async search(
    level: 'record',
    criteria: SearchCriteria,
    options?: StructuredSearchOptions
  ): Promise<SearchResponse<RecordSearchHit>>
  async search(
    level: 'protocluster',
    criteria: SearchCriteria,
    options?: StructuredSearchOptions
  ): Promise<SearchResponse<ProtoclusterSearchHit>>
  async search(
    level: SearchLevel,
    criteria: SearchCriteria,
    options?: StructuredSearchOptions
  ): Promise<SearchResponse<RegionSearchHit | RecordSearchHit | ProtoclusterSearchHit>>
  async search(
    level: SearchLevel,
    criteria: SearchCriteria,
    options: StructuredSearchOptions = {}
  ): Promise<SearchResponse<RegionSearchHit | RecordSearchHit | ProtoclusterSearchHit>> {
    const response = await this.axiosInstance.post(`/api/search/${level}`, {
      ...criteria,
      page: options.page ?? 1,
      per_page: options.perPage ?? 20,
      ...(options.sort ? { sort: options.sort } : {}),
      ...(options.facets?.length ? { facets: options.facets, facet_size: options.facetSize } : {})
    })
    return response.data
  }

  /** Suggest values of a field containing `contains`, counting regions, or protoclusters at that level. */
  async getFieldValues(
    field: string,
    contains: string = '',
    size: number = 20,
    level: SearchLevel = 'region'
  ): Promise<FieldValuesResponse> {
    const response = await this.axiosInstance.get<FieldValuesResponse>('/api/search/values', {
      params: { field, q: contains, size, level }
    })
    return response.data
  }

  async getSearchSchema(): Promise<SearchSchema> {
    const response = await this.axiosInstance.get<SearchSchema>('/api/search/schema')
    return response.data
  }

  /**
   * Get regions for a specific record
   */
  async getRegions(recordId: string): Promise<RegionsResponse> {
    // Extract actual record ID from entryId format (filename:recordId)
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<RegionsResponse>(
      `/api/records/${actualRecordId}/regions`
    )
    return response.data
  }

  /**
   * Get all features for a record (no region filtering)
   */
  async getRecordFeatures(recordId: string): Promise<FeaturesResponse> {
    // Extract actual record ID from entryId format (filename:recordId)
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<FeaturesResponse>(
      `/api/records/${actualRecordId}/features`
    )
    return response.data
  }

  /**
   * Get the features overlapping ranges of any number of records in one request,
   * in the order of the ranges. Does not change the entry loaded in the session.
   */
  async getFeaturesInRanges(
    ranges: FeatureRange[],
    options: FeatureRangeOptions = {}
  ): Promise<FeatureRangeResult[]> {
    const response = await this.axiosInstance.post<{
      results: { entry_id: string, start: number, end: number, features: FeaturesResponse['features'], error?: string }[]
    }>('/api/features/ranges', {
      ranges: ranges.map(({ entryId, start, end }) => ({ entry_id: entryId, start, end })),
      ...(options.types ? { types: options.types } : {}),
      ...(options.excludeQualifiers ? { exclude_qualifiers: options.excludeQualifiers } : {})
    })
    return response.data.results.map(({ entry_id, start, end, features, error }) => ({
      entryId: entry_id,
      start,
      end,
      features,
      ...(error ? { error } : {})
    }))
  }

  /**
   * Get PFAM domain color mapping
   */
  async getPfamColorMap(): Promise<PfamColorMap> {
    // Color map is a static frontend asset, not an API endpoint
    // Fetch from frontend origin regardless of API baseURL
    return fetchPfamColorMap()
  }

  /**
   * Get MiBIG entries for a specific locus_tag
   */
  async getMiBIGEntries(recordId: string, locusTag: string, region: string = '1'): Promise<MiBIGEntriesResponse> {
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<MiBIGEntriesResponse>(
      `/api/records/${actualRecordId}/mibig-entries/${locusTag}`,
      { params: { region } }
    )
    return response.data
  }

  /**
   * Get TFBS finder binding site hits for a region, or for every region of the record
   * when no region is given
   */
  async getTFBSHits(recordId: string, region?: string): Promise<TFBSHitsResponse> {
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<TFBSHitsResponse>(
      `/api/records/${actualRecordId}/tfbs-hits`,
      { params: region === undefined ? {} : { region } }
    )
    return response.data
  }

  /**
   * Get TTA codon positions for a record
   */
  async getTTACodons(recordId: string): Promise<TTACodonsResponse> {
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<TTACodonsResponse>(
      `/api/records/${actualRecordId}/tta-codons`
    )
    return response.data
  }

  /**
   * Get resistance features for a record
   */
  async getResistanceFeatures(recordId: string): Promise<ResistanceFeaturesResponse> {
    const actualRecordId = recordId.includes(':') ? recordId.split(':')[1] : recordId
    const response = await this.axiosInstance.get<ResistanceFeaturesResponse>(
      `/api/records/${actualRecordId}/resistance`
    )
    return response.data
  }
}
