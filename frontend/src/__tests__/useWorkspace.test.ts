import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { MULTI_VIEWER, RECORD_VIEWER, VIEWER, WORKSPACE_STORAGE_KEY, enlargedViewer, useWorkspace, type WorkspaceOptions } from '@/composables/useWorkspace'
import type { SearchHit } from '@/composables/useAdvancedSearch'
import type { BGCViewerAPIProvider } from '@/services/dataProviders/BGCViewerAPIProvider'
import type { SearchSchema } from '@/services/dataProviders/types'
import { RAW_QUERY_FIELD, conditionRow, createCondition } from '@/services/filterRows'

const schema: SearchSchema = {
  fields: [{
    name: 'text',
    kind: 'full_text',
    label: 'Any text',
    group: 'General',
    multi: false,
    default_search: true,
    description: '',
    operators: ['contains'],
    facet: false,
    sortable: false
  }],
  examples: [],
  query_syntax_url: 'https://example.test',
  raw_query_field: RAW_QUERY_FIELD
}

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value) },
    saved: () => JSON.parse(items.get(WORKSPACE_STORAGE_KEY) ?? 'null')
  }
}

function setup(storage?: ReturnType<typeof memoryStorage>, options: Omit<WorkspaceOptions, 'storage'> = {}) {
  const provider = {
    getSearchSchema: vi.fn().mockResolvedValue(schema),
    search: vi.fn().mockResolvedValue({ hits: [], has_more: false, total: 3, facets: {} }),
    getFieldValues: vi.fn()
  }
  const workspace = useWorkspace(() => provider as unknown as BGCViewerAPIProvider, {
    storage: storage as unknown as Storage,
    ...options
  })
  return { provider, workspace }
}

const coelicolor = () => [conditionRow(createCondition('text', 'contains', 'coelicolor'))]

describe('useWorkspace', () => {
  it('opens a first index in one search window that lists every region', async () => {
    const { provider, workspace } = setup()
    await workspace.openIndex()

    expect(workspace.searches.value.map(window => window.label)).toEqual(['Search 1'])
    expect(workspace.focus.value).toBe('search-1')
    expect(provider.search).toHaveBeenCalledTimes(1)
    expect(provider.search.mock.calls[0][0]).toBe('region')
  })

  it('lists every region in a window made before the index opened', async () => {
    const { provider, workspace } = setup()
    const first = workspace.addSearch()
    // Without an index, the window does not ask for its fields
    expect(provider.getSearchSchema).not.toHaveBeenCalled()

    await workspace.openIndex()
    expect(workspace.searches.value).toEqual([first])
    expect(first.search.state.response?.total).toBe(3)
  })

  it('fetches the schema once for all windows', async () => {
    const { provider, workspace } = setup()
    await workspace.openIndex()
    const second = workspace.addSearch()
    await flushPromises()

    expect(second.search.state.schema).toEqual(schema)
    expect(provider.getSearchSchema).toHaveBeenCalledTimes(1)
    // A new window only searches when asked
    expect(second.search.state.response).toBeNull()
    expect(workspace.focus.value).toBe(second.id)
  })

  it('duplicates a window with its query and runs it', async () => {
    const { provider, workspace } = setup()
    await workspace.openIndex()
    const [first] = workspace.searches.value
    first.search.state.rows = coelicolor()
    first.search.state.level = 'record'

    const copy = workspace.duplicateSearch(first.id)!
    await flushPromises()

    expect(copy.label).toBe('Search 1 (copy)')
    expect(copy.search.state.rows).toEqual(first.search.state.rows)
    expect(copy.search.state.rows).not.toBe(first.search.state.rows)
    expect(provider.search.mock.calls.slice(-1)[0][0]).toBe('record')
    expect(copy.search.state.searchedRows).toEqual(first.search.state.rows)
  })

  it('moves the focus to the window before a closed one, then to the viewer', async () => {
    const { workspace } = setup()
    const first = workspace.addSearch()
    const second = workspace.addSearch()
    const third = workspace.addSearch()

    workspace.focus.value = second.id
    workspace.removeSearch(second.id)
    expect(workspace.focus.value).toBe(first.id)

    workspace.removeSearch(third.id)
    expect(workspace.focus.value).toBe(first.id)

    workspace.removeSearch(first.id)
    expect(workspace.focus.value).toBe(VIEWER)
  })

  it('tells which window dropped its selected hits as it searched something new', async () => {
    const onSelectionCleared = vi.fn()
    const { workspace } = setup(undefined, { onSelectionCleared })
    await workspace.openIndex()
    const { search } = workspace.searches.value[0]
    search.state.selectedHits = [{ region_id: 'r1' }] as unknown as SearchHit[]

    search.state.rows = coelicolor()
    await search.searchNow()
    expect(search.state.selectedHits).toEqual([])
    expect(onSelectionCleared).toHaveBeenCalledTimes(1)
    expect(onSelectionCleared).toHaveBeenCalledWith('search-1')
  })

  it('starts no search in a window closed while it fetches its fields', async () => {
    const { provider, workspace } = setup()
    await workspace.openIndex()
    provider.search.mockClear()

    const window = workspace.addSearch({ rows: coelicolor() }, { run: true })
    workspace.removeSearch(window.id)
    await flushPromises()
    expect(provider.search).not.toHaveBeenCalled()
    expect(window.search.state.schema).toBeNull()
  })

  it('runs the searched queries again on another index and keeps the others unsearched', async () => {
    const { provider, workspace } = setup()
    await workspace.openIndex()
    const [first] = workspace.searches.value
    first.search.state.rows = coelicolor()
    await first.search.search()
    const draft = workspace.addSearch()
    await flushPromises()
    draft.search.state.rows = coelicolor()
    provider.search.mockClear()

    await workspace.openIndex()

    expect(provider.getSearchSchema).toHaveBeenCalledTimes(2)
    expect(provider.search).toHaveBeenCalledTimes(1)
    expect(provider.search.mock.calls[0][1].filter.conditions[0]).toMatchObject({ value: 'coelicolor' })
    expect(first.search.state.rows).toMatchObject([{ condition: { value: 'coelicolor' } }])
    expect(first.search.state.response).not.toBeNull()
    expect(draft.search.state.response).toBeNull()
    expect(draft.search.state.rows).toHaveLength(1)
  })

  describe('saving in the browser', () => {
    it('saves the windows as they change, with what they searched but not the results', async () => {
      const storage = memoryStorage()
      const { workspace } = setup(storage)
      await workspace.openIndex()
      const [first] = workspace.searches.value
      first.label = 'Coelicolor'
      first.search.state.rows = coelicolor()
      await first.search.search()
      first.search.state.level = 'record'
      await flushPromises()

      const saved = storage.saved()
      expect(saved).toMatchObject({
        version: 1,
        focus: first.id,
        searches: [{
          id: first.id,
          label: 'Coelicolor',
          level: 'record',
          searchedLevel: 'region',
          rows: [{ condition: { value: 'coelicolor' } }],
          searchedRows: [{ condition: { value: 'coelicolor' } }]
        }]
      })
      expect(JSON.stringify(saved)).not.toContain('"total"')

      workspace.removeSearch(first.id)
      await flushPromises()
      expect(storage.saved().searches).toEqual([])
    })

    it('brings the windows back and runs what they searched once the index opens', async () => {
      const storage = memoryStorage()
      const before = setup(storage).workspace
      await before.openIndex()
      const [first] = before.searches.value
      first.search.state.rows = coelicolor()
      first.search.state.level = 'record'
      await first.search.search()
      // Edited after the search, and not searched again
      first.search.state.rows = [...coelicolor(), ...coelicolor()]
      const second = before.addSearch()
      second.label = 'Draft'
      second.search.state.rows = coelicolor()
      before.focus.value = first.id
      await flushPromises()

      const { provider, workspace } = setup(memoryStorage({ [WORKSPACE_STORAGE_KEY]: JSON.stringify(storage.saved()) }))
      expect(workspace.searches.value.map(window => [window.id, window.label])).toEqual([
        ['search-1', 'Search 1'],
        ['search-2', 'Draft']
      ])
      expect(workspace.focus.value).toBe('search-1')
      const [restored, draft] = workspace.searches.value
      expect(restored.search.state.rows).toHaveLength(2)
      expect(provider.search).not.toHaveBeenCalled()

      await workspace.openIndex()

      // Only the search that ran before runs again, as it was searched
      expect(provider.search).toHaveBeenCalledTimes(1)
      const [level, criteria] = provider.search.mock.calls[0]
      expect(level).toBe('record')
      expect(criteria.filter.conditions).toHaveLength(1)
      expect(restored.search.state.response).not.toBeNull()
      expect(restored.search.state.rows).toHaveLength(2)
      expect(draft.search.state.response).toBeNull()
      expect(draft.search.state.rows).toMatchObject([{ condition: { value: 'coelicolor' } }])

      // New windows are numbered after the restored ones
      expect(workspace.addSearch().label).toBe('Search 3')
    })

    describe('selections', () => {
      const hit = (region: number) => ({
        score: 1,
        fields: {
          record: 'recA', region, start: 0, end: 1000, length: 1000,
          product: ['NRPS'], product_category: ['NRPS'], output_file: 'recA.json'
        }
      })

      // A workspace whose search ran on the given index, with two hits selected, saved and reloaded
      async function reloaded(index: string) {
        const storage = memoryStorage()
        const before = setup(storage).workspace
        await before.openIndex(index)
        const [first] = before.searches.value
        first.search.state.selectedHits = [hit(2), hit(1)]
        await flushPromises()
        expect(storage.saved()).toMatchObject({ index, searches: [{ selectedHits: [hit(2), hit(1)] }] })
        return setup(memoryStorage({ [WORKSPACE_STORAGE_KEY]: JSON.stringify(storage.saved()) })).workspace
      }

      it('come back, and stay when the index they were made on opens', async () => {
        const workspace = await reloaded('/data/index')
        const [restored] = workspace.searches.value
        expect(restored.search.state.selectedHits).toEqual([hit(2), hit(1)])

        const opening = workspace.openIndex('/data/index')
        // Kept from the start, so the viewer can show them while the search runs again
        expect(restored.search.state.selectedHits).toEqual([hit(2), hit(1)])
        await opening
        expect(restored.search.state.response).not.toBeNull()
        expect(restored.search.state.selectedHits).toEqual([hit(2), hit(1)])

        // A new search starts without them, as always
        await restored.search.search()
        expect(restored.search.state.selectedHits).toEqual([])
      })

      it('keep how the tracks of the compared items were shifted and reversed', async () => {
        const storage = memoryStorage()
        const before = setup(storage).workspace
        before.trackPlacements.value = { 'recA.json:recA:r1': { offset: -120, reversed: true }, 'recA.json:recA:r2': { offset: 40 } }
        await flushPromises()
        expect(storage.saved().trackPlacements).toEqual(before.trackPlacements.value)

        // Saved placements that are not placements are left out
        const saved = { ...storage.saved(), trackPlacements: { ...storage.saved().trackPlacements, bad: { offset: 'far' }, worse: 3 } }
        const { workspace } = setup(memoryStorage({ [WORKSPACE_STORAGE_KEY]: JSON.stringify(saved) }))
        expect(workspace.trackPlacements.value).toEqual({
          'recA.json:recA:r1': { offset: -120, reversed: true },
          'recA.json:recA:r2': { offset: 40 }
        })
      })

      it('are dropped when another index opens', async () => {
        const workspace = await reloaded('/data/index')
        const [restored] = workspace.searches.value
        const opening = workspace.openIndex('/data/other')
        expect(restored.search.state.selectedHits).toEqual([])
        await opening
        expect(restored.search.state.selectedHits).toEqual([])
      })

      it('are only restored for a search that ran', () => {
        const { workspace } = setup(memoryStorage({
          [WORKSPACE_STORAGE_KEY]: JSON.stringify({
            version: 1,
            focus: 'viewer',
            index: '',
            searches: [{ id: 'search-1', label: 'Search 1', rows: [], searchedRows: null, selectedHits: [hit(1)] }]
          })
        }))
        expect(workspace.searches.value[0].search.state.selectedHits).toEqual([])
      })
    })

    it('starts without windows when the saved value cannot be used', () => {
      for (const value of ['not json', '{"version":2,"searches":[]}', '{"version":1,"searches":[{"id":"x"}]}']) {
        const { workspace } = setup(memoryStorage({ [WORKSPACE_STORAGE_KEY]: value }))
        expect(workspace.searches.value).toEqual([])
      }
    })
  })
})

describe('enlargedViewer', () => {
  const both = { multi: true, record: true }

  it('enlarges the viewer the focus names', () => {
    expect(enlargedViewer(MULTI_VIEWER, both)).toBe('multi')
    expect(enlargedViewer(RECORD_VIEWER, both)).toBe('record')
  })

  it('enlarges the compared items first for the viewers in general', () => {
    expect(enlargedViewer(VIEWER, both)).toBe('multi')
    expect(enlargedViewer(VIEWER, { multi: false, record: true })).toBe('record')
  })

  it('enlarges the other viewer while the one named shows nothing', () => {
    expect(enlargedViewer(RECORD_VIEWER, { multi: true, record: false })).toBe('multi')
    expect(enlargedViewer(MULTI_VIEWER, { multi: false, record: true })).toBe('record')
    expect(enlargedViewer(RECORD_VIEWER, { multi: false, record: false })).toBe('empty')
  })
})
