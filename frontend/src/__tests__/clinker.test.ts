import { flushPromises, mount } from '@vue/test-utils'
import { api } from '@/services/api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ClinkerDialog from '@/components/ClinkerDialog.vue'
import { clinkerCluster, clinkerClusters, runClinker } from '@/services/clinker'
import type { FeatureRange, FeatureRangeOptions } from '@/services/dataProviders/types'
import type { MultiViewItem } from '@/services/searchNavigation'

vi.mock('@/services/api', () => ({ api: { post: vi.fn() } }))

const item = (record: string, region: number, start: number, end: number, provider?: any): MultiViewItem => ({
  key: `${record}.json:${record}:r${region}`,
  entryId: `${record}.json:${record}`,
  recordId: record,
  filename: `${record}.json`,
  label: `${record} r${region}`,
  start,
  end,
  regionId: `region_${region}`,
  protoclusterNumber: null,
  ...(provider ? { provider } : {})
})

// Each range has two genes: one at its start, one crossing its end; recBad fails
function fakeProvider() {
  return {
    getFeaturesInRanges: vi.fn(async (ranges: FeatureRange[], _options?: FeatureRangeOptions) =>
      ranges.map(range => range.entryId.startsWith('recBad')
        ? { ...range, features: [], error: 'Record not found' }
        : {
            ...range,
            features: [
              { type: 'CDS', location: `[${range.start}:${range.start + 300}](+)`, qualifiers: { locus_tag: [`${range.entryId}-g1`], product: ['synthase'], translation: ['MKV'] } },
              { type: 'CDS', location: `[${range.end - 100}:${range.end + 200}](-)`, qualifiers: { gene: ['abcX'] } }
            ]
          }))
  }
}

describe('clinkerCluster', () => {
  it('makes a locus of the item, with its genes cut at its edges', () => {
    const features = [
      { type: 'CDS', location: '[50:400](+)', qualifiers: { locus_tag: ['t1'], gene: ['g1'], product: ['PKS'], translation: ['MKVL'], note: ['left out'] } },
      { type: 'CDS', location: 'join{[1100:1300](-), [900:1000](-)}', qualifiers: { protein_id: ['P1'] } },
      { type: 'CDS', location: '[5000:6000](+)', qualifiers: { locus_tag: ['outside'] } },
      { type: 'PFAM_domain', location: '[100:200](+)', qualifiers: {} }
    ]
    expect(clinkerCluster(item('recA', 1, 100, 1200), features as any)).toEqual({
      name: 'recA r1',
      loci: [{
        name: 'recA',
        start: 100,
        end: 1200,
        genes: [
          { label: 't1', names: { locus_tag: 't1', gene: 'g1', product: 'PKS' }, start: 100, end: 400, strand: 1, translation: 'MKVL' },
          { label: 'CDS', names: { protein_id: 'P1' }, start: 900, end: 1200, strand: -1, translation: '' }
        ]
      }]
    })
  })
})

describe('clinkerClusters', () => {
  it('fetches the CDS with their sequences from each item\'s source, and keeps the items\' order', async () => {
    const one = fakeProvider()
    const two = fakeProvider()
    const items = [item('recA', 1, 0, 1000, one), item('recB', 2, 0, 500, two), item('recC', 1, 2000, 3000, one)]
    const { clusters, failures } = await clinkerClusters(items)

    expect(one.getFeaturesInRanges).toHaveBeenCalledTimes(1)
    expect(one.getFeaturesInRanges.mock.calls[0][0].map(range => range.entryId)).toEqual(['recA.json:recA', 'recC.json:recC'])
    // The sequences are not left out, as they are in the multi view
    expect(one.getFeaturesInRanges.mock.calls[0][1]).toEqual({ types: ['CDS'] })
    expect(clusters.map(cluster => cluster.name)).toEqual(['recA r1', 'recB r2', 'recC r1'])
    expect(failures).toEqual([])
  })

  it('leaves out items whose record could not be loaded', async () => {
    const provider = fakeProvider()
    const { clusters, failures } = await clinkerClusters([item('recA', 1, 0, 1000), item('recBad', 1, 0, 1000)], provider)
    expect(clusters.map(cluster => cluster.name)).toEqual(['recA r1'])
    expect(failures).toEqual([{ label: 'recBad r1', error: 'Record not found' }])
  })
})

describe('runClinker', () => {
  afterEach(() => { vi.mocked(api.post).mockReset() })

  it('posts the clusters and returns clinker\'s page', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: '<html>clinker</html>' })
    await expect(runClinker([], { identity: 0.5 })).resolves.toBe('<html>clinker</html>')
    expect(api.post).toHaveBeenCalledWith('/api/clinker', { clusters: [], identity: 0.5 }, { responseType: 'text' })
  })

  it('gives the backend\'s error, which comes as text', async () => {
    vi.mocked(api.post).mockRejectedValue({ message: 'Request failed', response: { data: '{"error": "At most 25 clusters"}' } })
    await expect(runClinker([])).rejects.toThrow('At most 25 clusters')
  })
})

describe('ClinkerDialog', () => {
  afterEach(() => {
    vi.mocked(api.post).mockReset()
    document.body.innerHTML = ''
  })

  const items = [item('recA', 1, 0, 1000), item('recB', 2, 0, 500)]

  it('runs clinker when opened, and shows its page in a sandboxed frame', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: '<html>page</html>' })
    const wrapper = mount(ClinkerDialog, {
      props: { open: false, items, dataProvider: fakeProvider(), itemKind: 'region' },
      attachTo: document.body
    })
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()

    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(1)
    const frame = wrapper.find('iframe')
    expect(frame.attributes('srcdoc')).toBe('<html>page</html>')
    // Never with allow-same-origin, which would let the page reach the app
    expect(frame.attributes('sandbox')).toBe('allow-scripts allow-downloads allow-modals')

    // Reopened for the same items, the comparison is kept
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(1)

    // Other items are compared anew
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ items: [...items, item('recC', 1, 0, 800)] })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('needs two items with genes, and shows the items left out', async () => {
    const wrapper = mount(ClinkerDialog, {
      props: { open: true, items: [items[0], item('recBad', 1, 0, 100)], dataProvider: fakeProvider() },
      attachTo: document.body
    })
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('recBad r1: Record not found')
    expect(wrapper.text()).toContain('at least two items')
    expect(wrapper.find('iframe').exists()).toBe(false)
    wrapper.unmount()
  })
})
