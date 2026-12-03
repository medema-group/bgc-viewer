import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => ({ files: new Map<string, any[]>() }))

vi.mock('@/services/fileStorage', () => ({
  fileStorage: {
    loadFiles: vi.fn(async (source: string) => stored.files.get(source) ?? []),
    saveFiles: vi.fn(async (files: any[], source: string) => { stored.files.set(source, files) })
  }
}))

import AccessionLoader from '@/components/AccessionLoader.vue'
import { fileStorage } from '@/services/fileStorage'

const entryFile = (accession: string) => {
  const name = `${accession}.json`
  return { name, type: 'json', file: new File(['{}'], name, { type: 'application/json' }) }
}

const sentNames = (wrapper: ReturnType<typeof mount>) =>
  (wrapper.emitted('files-loaded') ?? []).map(([files, options]: any) => [files.map((file: any) => file.name), options])

describe('AccessionLoader', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    stored.files.clear()
    vi.mocked(fileStorage.saveFiles).mockClear()
    fetchMock.mockReset()
    fetchMock.mockImplementation(async () => new Response('{"records": []}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('brings back its stored entries, without selecting any', async () => {
    stored.files.set('mibig', [entryFile('BGC0000001.4'), entryFile('BGC0000002.4')])
    const wrapper = mount(AccessionLoader, { props: { source: 'mibig' } })
    await flushPromises()

    expect(wrapper.findAll('.entry-accession').map(entry => entry.text())).toEqual(['BGC0000001.4', 'BGC0000002.4'])
    expect(sentNames(wrapper)).toEqual([[['BGC0000001.4.json', 'BGC0000002.4.json'], {}]])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('adds an accession from the URL to the stored ones, and selects it', async () => {
    stored.files.set('mibig', [entryFile('BGC0000001.4')])
    const wrapper = mount(AccessionLoader, { props: { source: 'mibig', addAccessions: ['BGC0000002.4'] } })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/mibig/BGC0000002.4', expect.anything())
    expect(sentNames(wrapper)).toEqual([
      [['BGC0000001.4.json'], {}],
      [['BGC0000001.4.json', 'BGC0000002.4.json'], { select: 'BGC0000002.4.json' }]
    ])
    expect(stored.files.get('mibig')!.map(file => file.name)).toEqual(['BGC0000001.4.json', 'BGC0000002.4.json'])
  })

  it('selects an accession from the URL that is there already, without fetching it again', async () => {
    stored.files.set('mibig', [entryFile('BGC0000001.4')])
    const wrapper = mount(AccessionLoader, { props: { source: 'mibig', addAccessions: ['BGC0000001.4'] } })
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(sentNames(wrapper).at(-1)).toEqual([['BGC0000001.4.json'], { select: 'BGC0000001.4.json' }])
  })

  it('adds entries from the form to the list, and removes them one by one', async () => {
    const wrapper = mount(AccessionLoader, { props: { source: 'mibig' } })
    await flushPromises()

    for (const accession of ['BGC0000001.4', 'BGC0000002.4']) {
      await wrapper.get('input').setValue(accession)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
    }
    expect(wrapper.findAll('.entry-accession').map(entry => entry.text())).toEqual(['BGC0000001.4', 'BGC0000002.4'])
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('')

    await wrapper.get('[aria-label="Remove BGC0000001.4"]').trigger('click')
    await flushPromises()

    expect(sentNames(wrapper).at(-1)).toEqual([['BGC0000002.4.json'], {}])
    expect(stored.files.get('mibig')!.map(file => file.name)).toEqual(['BGC0000002.4.json'])
  })

  it('says what is wrong with an accession that does not fit, or does not load', async () => {
    const wrapper = mount(AccessionLoader, { props: { source: 'mibig' } })
    await flushPromises()

    await wrapper.get('input').setValue('not an id')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('.error-message').text()).toContain('Invalid versioned entry ID')

    fetchMock.mockImplementationOnce(async () => new Response('{"error": "Entry not found"}', { status: 404 }))
    await wrapper.get('input').setValue('BGC9999999.1')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('.error-message').text()).toBe('Entry not found')
    expect(wrapper.findAll('.entry')).toHaveLength(0)
    expect(wrapper.emitted('files-loaded')).toBeUndefined()
  })
})
