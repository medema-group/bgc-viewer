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

function fakeProvider() {
  return {
    getFeaturesInRanges: vi.fn(async (ranges: FeatureRange[], _options?: FeatureRangeOptions) =>
      ranges.map(range => ({
        ...range,
        features: [{ type: 'CDS', location: `[${range.start}:${range.start + 500}](+)`, qualifiers: { locus_tag: [`${range.entryId}-g1`] } }]
      })))
  }
}

describe('MultiRegionViewer', () => {
  beforeEach(() => {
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
