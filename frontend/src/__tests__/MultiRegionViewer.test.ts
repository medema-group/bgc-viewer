import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MultiRegionViewer from '@/components/MultiRegionViewer.vue'
import type { FeatureRange, FeatureRangeOptions } from '@/services/dataProviders/types'
import type { MultiViewItem } from '@/services/searchNavigation'

const item = (record: string, region: number, start: number, end: number): MultiViewItem => ({
  key: `${record}.json:${record}:r${region}`,
  entryId: `${record}.json:${record}`,
  recordId: record,
  filename: `${record}.json`,
  label: `${record} r${region}`,
  start,
  end,
  regionId: `region_${region}`,
  protoclusterNumber: null
})

const items = [item('recA', 1, 1000, 3000), item('recB', 2, 0, 1000)]

// Each range has a gene at its start, with a domain in it; the provider returns the types asked
function fakeProvider() {
  return {
    getFeaturesInRanges: vi.fn(async (ranges: FeatureRange[], options?: FeatureRangeOptions) =>
      ranges.map(range => ({
        ...range,
        features: [
          { type: 'CDS', location: `[${range.start}:${range.start + 500}](+)`, qualifiers: { locus_tag: [`${range.entryId}-g1`] } },
          { type: 'PFAM_domain', location: `[${range.start + 100}:${range.start + 300}](+)`, qualifiers: { aSDomain: ['PKS_KS'], db_xref: ['PF00109.30'] } }
        ].filter(feature => !options?.types || options.types.includes(feature.type))
      }))),
    getPfamColorMap: vi.fn(async () => ({ PF00109: '#123456' }))
  }
}

describe('MultiRegionViewer', () => {
  beforeEach(() => {
    localStorage.clear()
    global.ResizeObserver = vi.fn().mockImplementation(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }))
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  const mountViewer = async (props: Record<string, unknown> = {}) => {
    const provider = fakeProvider()
    const wrapper = mount(MultiRegionViewer, {
      props: { dataProvider: provider, items, itemKind: 'region', ...props },
      attachTo: document.body
    })
    await flushPromises()
    return { wrapper, provider }
  }

  const label = (wrapper: ReturnType<typeof mount>, key: string) =>
    (wrapper.element as HTMLElement).querySelector<SVGGElement>(`[id="${key}-label"]`)!

  it('draws only the solo item, without the bar, and all of them again without it', async () => {
    const { wrapper, provider } = await mountViewer({ soloKey: items[1].key })
    expect(wrapper.findAll('.track-label').map(text => text.text())).toEqual(['recB r2'])
    expect(wrapper.find('.multi-bar').exists()).toBe(false)

    await wrapper.setProps({ soloKey: null })
    await flushPromises()
    expect(wrapper.findAll('.track-label').map(text => text.text())).toEqual(['recA r1', 'recB r2'])
    expect(wrapper.find('.multi-bar').exists()).toBe(true)
    // The features of both were fetched once, at the start
    expect(provider.getFeaturesInRanges).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('fetches only the CDS of the item ranges and draws a track for each item', async () => {
    const { wrapper, provider } = await mountViewer()
    expect(provider.getFeaturesInRanges).toHaveBeenCalledTimes(1)
    const [ranges, options] = provider.getFeaturesInRanges.mock.calls[0]
    expect(ranges.map(range => [range.entryId, range.start, range.end])).toEqual([
      ['recA.json:recA', 1000, 3000],
      ['recB.json:recB', 0, 1000]
    ])
    expect(options).toEqual({ types: ['CDS'], excludeQualifiers: ['translation'] })
    expect(wrapper.findAll('.track-label').map(text => text.text())).toEqual(['recA r1', 'recB r2'])
    wrapper.unmount()
  })

  it('only fetches the ranges of newly added items', async () => {
    const { wrapper, provider } = await mountViewer()
    const added = item('recC', 3, 500, 900)
    await wrapper.setProps({ items: [...items, added] })
    await flushPromises()
    expect(provider.getFeaturesInRanges).toHaveBeenCalledTimes(2)
    expect(provider.getFeaturesInRanges.mock.calls[1][0].map(range => range.entryId)).toEqual(['recC.json:recC'])
    wrapper.unmount()
  })

  it('shows the domains on grey genes with the switch, fetching only the domains of shown ranges', async () => {
    const { wrapper, provider } = await mountViewer()
    const domains = () => wrapper.findAll('.element.feature-pfam')
    expect(domains()).toHaveLength(0)

    await wrapper.get('input[role="switch"]').setValue(true)
    await flushPromises()
    expect(provider.getFeaturesInRanges).toHaveBeenCalledTimes(2)
    const [ranges, options] = provider.getFeaturesInRanges.mock.calls[1]
    expect(ranges).toHaveLength(2)
    expect(options).toEqual({ types: ['PFAM_domain'], excludeQualifiers: ['translation'] })
    expect(provider.getPfamColorMap).toHaveBeenCalledOnce()
    expect(wrapper.get('.multi-summary').text()).toMatch(/^Genes and Pfam domains of 2 regions/)
    expect(domains()).toHaveLength(2)
    const domainRect = domains()[0].element.querySelector('rect:not(.annotation-backdrop)') as SVGRectElement
    expect(domainRect.style.fill).toBe('#123456')
    // A pixel less above and below than the gene arrows' bodies, half the 34 px track
    expect(Number(domainRect.getAttribute('height'))).toBe(15)

    // Switching back and forth needs nothing new; a new item needs both types
    await wrapper.get('input[role="switch"]').setValue(false)
    await flushPromises()
    expect(domains()).toHaveLength(0)
    await wrapper.get('input[role="switch"]').setValue(true)
    await wrapper.setProps({ items: [...items, item('recC', 3, 500, 900)] })
    await flushPromises()
    expect(provider.getFeaturesInRanges).toHaveBeenCalledTimes(3)
    expect(provider.getFeaturesInRanges.mock.calls[2][1]).toEqual({ types: ['CDS', 'PFAM_domain'], excludeQualifiers: ['translation'] })
    expect(provider.getPfamColorMap).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('remembers showing the domains', async () => {
    const first = await mountViewer()
    await first.wrapper.get('input[role="switch"]').setValue(true)
    await flushPromises()
    first.wrapper.unmount()

    const { wrapper, provider } = await mountViewer()
    expect((wrapper.get('input[role="switch"]').element as HTMLInputElement).checked).toBe(true)
    expect(provider.getFeaturesInRanges.mock.calls[0][1]).toEqual({ types: ['CDS', 'PFAM_domain'], excludeQualifiers: ['translation'] })
    wrapper.unmount()
  })

  it('places tracks as given, and reverses them from their menu', async () => {
    const { wrapper } = await mountViewer({ placements: { [items[1].key]: { offset: 200 } } })
    // Where the gene of the second item starts, in pixels
    const geneX = () => Number(wrapper.element
      .querySelector(`[id="${items[1].key}:cds:0"] path:not(.annotation-backdrop)`)!
      .getAttribute('d')!.trim().match(/^M\s*(-?[\d.]+)/)![1])
    const shifted = geneX()
    await wrapper.setProps({ placements: {} })
    expect(geneX()).toBeLessThan(shifted)

    // The second track is 34-68 px down the chart; in jsdom, pointer positions are client positions
    wrapper.element.querySelector('svg')!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 50 }))
    Array.from(document.querySelectorAll<HTMLElement>('.track-viewer-menu-item'))
      .find(item => item.textContent?.includes('Reverse direction'))!
      .click()

    expect(wrapper.emitted('update:placements')).toEqual([[{ [items[1].key]: { reversed: true } }]])
    expect(label(wrapper, items[1].key).classList.contains('reversed')).toBe(true)
    wrapper.unmount()
  })

  it('asks to inspect the item of a clicked label and marks the inspected one', async () => {
    const { wrapper } = await mountViewer()
    label(wrapper, items[1].key).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(wrapper.emitted('inspect')).toEqual([[items[1]]])

    await wrapper.setProps({ inspectedKey: items[1].key })
    expect(label(wrapper, items[1].key).classList.contains('selected')).toBe(true)
    expect(label(wrapper, items[0].key).classList.contains('selected')).toBe(false)
    wrapper.unmount()
  })
})
