import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import ExternalRecordsList from '@/components/ExternalRecordsList.vue'
import {
  UPLOAD_SOURCE,
  multiViewItemFromExternalPart,
  parseSavedExternalSelection,
  protoclustersOf,
  useExternalRecords,
  type LoadedFile
} from '@/composables/useExternalRecords'

// jsdom's File lacks text(), which browsers have.
const fileWithText = (content: string, name: string): File => {
  const file = new File([content], name, { type: 'application/json' })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(content), configurable: true, writable: true })
  return file
}

const antismashFile = (name: string, recordIds: string[]): LoadedFile => {
  const data = {
    version: '8.0.0',
    input_file: name.replace('.json', '.gbk'),
    records: recordIds.map(id => ({
      id,
      description: `${id} description`,
      features: [
        { type: 'region', location: '[0:100](+)', qualifiers: { region_number: ['1'], product: ['NRPS'] } },
        { type: 'CDS', location: '[10:50](+)', qualifiers: {} }
      ]
    }))
  }
  return {
    name,
    type: 'json',
    file: fileWithText(JSON.stringify(data), name)
  }
}

describe('useExternalRecords', () => {
  it('keeps the provider of a file sent again, without parsing it again', async () => {
    const loaded = useExternalRecords()
    const first = antismashFile('first.json', ['recA'])
    const read = vi.spyOn(first.file, 'text')

    const [before] = await loaded.setFiles(UPLOAD_SOURCE, [first])
    // An upload added: the loader sends the whole list, the earlier file included
    await loaded.setFiles(UPLOAD_SOURCE, [first, antismashFile('second.json', ['recB'])])
    // And removed again
    await loaded.setFiles(UPLOAD_SOURCE, [first])

    expect(loaded.records.value.map(record => record.recordId)).toEqual(['recA'])
    expect(loaded.records.value[0].provider).toBe(before.provider)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reads a file that failed to parse again when it is sent again', async () => {
    const loaded = useExternalRecords()
    const file = antismashFile('broken.json', ['recA'])
    const content = await file.file.text()
    const read = vi.spyOn(file.file, 'text').mockResolvedValueOnce('{ not json')

    expect(await loaded.setFiles(UPLOAD_SOURCE, [file])).toEqual([])
    expect(loaded.error.value).toContain('Could not read the loaded files')

    read.mockResolvedValueOnce(content)
    expect((await loaded.setFiles(UPLOAD_SOURCE, [file])).map(record => record.recordId)).toEqual(['recA'])
  })

  it('lists the records of each source, uploads first', async () => {
    const loaded = useExternalRecords()

    await loaded.setFiles('mibig', [antismashFile('BGC0000001.1.json', ['BGC0000001'])])
    const uploads = await loaded.setFiles(UPLOAD_SOURCE, [antismashFile('mine.json', ['recA', 'recB'])])

    expect(uploads.map(record => record.recordId)).toEqual(['recA', 'recB'])
    expect(loaded.records.value.map(record => [record.sourceLabel, record.recordId])).toEqual([
      ['Uploaded file', 'recA'],
      ['Uploaded file', 'recB'],
      ['MIBiG', 'BGC0000001']
    ])
    expect(loaded.records.value[0]).toMatchObject({
      entryId: 'mine.json:recA',
      filename: 'mine.json',
      description: 'recA description',
      regionCount: 1,
      featureCount: 2
    })
    expect(loaded.regions.value.map(region => [region.record.recordId, region.regionId, region.length])).toEqual([
      ['recA', 'region_1', 100],
      ['recB', 'region_1', 100],
      ['BGC0000001', 'region_1', 100]
    ])
  })

  it('replaces the files of one source and leaves the others', async () => {
    const loaded = useExternalRecords()
    await loaded.setFiles(UPLOAD_SOURCE, [antismashFile('mine.json', ['recA'])])
    await loaded.setFiles('mibig', [antismashFile('BGC0000001.1.json', ['BGC0000001'])])

    await loaded.setFiles('mibig', [antismashFile('BGC0000002.1.json', ['BGC0000002'])])
    expect(loaded.records.value.map(record => record.recordId)).toEqual(['recA', 'BGC0000002'])

    await loaded.setFiles(UPLOAD_SOURCE, [])
    loaded.removeSource('mibig')
    expect(loaded.records.value).toEqual([])
  })

  describe('a load overtaken while it parses', () => {
    /** A file whose reading waits until `finish` is called with the content to read. */
    function slowFile(name: string) {
      const file = antismashFile(name, ['recA'])
      const content = file.file.text()
      let finish!: (text?: string) => void
      vi.spyOn(file.file, 'text').mockReturnValueOnce(new Promise<string>(resolve => {
        finish = async (text?: string) => resolve(text ?? await content)
      }))
      return { file, finish: (text?: string) => finish(text) }
    }

    it('does not bring back uploads removed meanwhile', async () => {
      const loaded = useExternalRecords()
      const slow = slowFile('slow.json')

      const pending = loaded.setFiles(UPLOAD_SOURCE, [slow.file])
      // Every upload removed: the loader sends an empty list
      await loaded.setFiles(UPLOAD_SOURCE, [])
      slow.finish()

      expect(await pending).toEqual([])
      expect(loaded.records.value).toEqual([])
    })

    it('does not bring back a source removed meanwhile', async () => {
      const loaded = useExternalRecords()
      const slow = slowFile('BGC0000001.1.json')

      const pending = loaded.setFiles('mibig', [slow.file])
      loaded.removeSource('mibig')
      slow.finish()

      expect(await pending).toEqual([])
      expect(loaded.records.value).toEqual([])
    })

    it('neither replaces a newer selection nor reports its own error', async () => {
      const loaded = useExternalRecords()
      const slow = slowFile('slow.json')

      const pending = loaded.setFiles(UPLOAD_SOURCE, [slow.file])
      await loaded.setFiles(UPLOAD_SOURCE, [antismashFile('newer.json', ['recB'])])
      slow.finish('{ not json')
      await pending

      expect(loaded.records.value.map(record => record.recordId)).toEqual(['recB'])
      expect(loaded.error.value).toBeNull()
      expect(loaded.loading.value).toBe(false)
    })

    it('leaves other sources alone', async () => {
      const loaded = useExternalRecords()
      const slow = slowFile('mine.json')

      const pending = loaded.setFiles(UPLOAD_SOURCE, [slow.file])
      await loaded.setFiles('mibig', [antismashFile('BGC0000001.1.json', ['BGC0000001'])])
      slow.finish()
      await pending

      expect(loaded.records.value.map(record => record.recordId)).toEqual(['recA', 'BGC0000001'])
    })
  })

  it('reports files it cannot read', async () => {
    const loaded = useExternalRecords()
    const broken = { name: 'broken.json', type: 'json', file: fileWithText('{', 'broken.json') }

    expect(await loaded.setFiles(UPLOAD_SOURCE, [broken])).toEqual([])
    expect(loaded.error.value).toMatch(/Could not read the loaded files/)
    expect(loaded.loading.value).toBe(false)
  })
})

describe('ExternalRecordsList', () => {
  it('selects records and removes a downloaded source once', async () => {
    const loaded = useExternalRecords()
    await loaded.setFiles(UPLOAD_SOURCE, [antismashFile('mine.json', ['recA'])])
    await loaded.setFiles('mibig', [antismashFile('BGC.json', ['BGC0000001', 'BGC0000002'])])
    const records = loaded.records.value

    const wrapper = mount(ExternalRecordsList, { props: { records, selectedKeys: [records[1].key] } })

    expect(wrapper.findAll('tbody tr')[1].classes()).toContain('selected')
    expect(wrapper.findAll('tbody tr')[0].findAll('td').map(td => td.text()).slice(0, 4)).toEqual([
      'recA',
      'Uploaded file',
      'mine.json',
      'recA description'
    ])
    // Uploads are removed in the load dialog; a downloaded source has one remove button
    expect(wrapper.findAll('td.remove button')).toHaveLength(1)

    await wrapper.findAll('tbody tr')[2].trigger('click')
    await wrapper.get('[aria-label="Remove MIBiG records"]').trigger('click')

    expect(wrapper.emitted('select')).toEqual([[records[2]]])
    expect(wrapper.emitted('remove-source')).toEqual([['mibig']])
  })

  it('lists regions with their record when asked for the region level', async () => {
    const loaded = useExternalRecords()
    await loaded.setFiles('mibig', [antismashFile('BGC.json', ['BGC0000001', 'BGC0000002'])])
    const regions = loaded.regions.value

    const wrapper = mount(ExternalRecordsList, {
      props: { records: loaded.records.value, regions, level: 'region', selectedKeys: [regions[1].key] }
    })

    expect(wrapper.findAll('tbody tr')[1].classes()).toContain('selected')
    expect(wrapper.findAll('tbody tr')[0].findAll('td:not(.pick)').map(td => td.text()).slice(0, 6)).toEqual([
      'BGC0000001',
      '1',
      '0.1',
      'NRPS',
      'MIBiG',
      'BGC.json'
    ])
    expect(wrapper.findAll('td.remove button')).toHaveLength(1)

    await wrapper.findAll('tbody tr')[1].trigger('click')
    expect(wrapper.emitted('select-parts')).toEqual([[[regions[1]], { exclusive: true }]])
  })
})

describe('parseSavedExternalSelection', () => {
  it('keeps the level and the keys of uploads', () => {
    expect(parseSavedExternalSelection({
      level: 'record',
      keys: ['upload/a.json:rec', 'mibig/BGC0000001', 'upload/a.json:rec#r1c1', 3]
    })).toEqual({ level: 'record', keys: ['upload/a.json:rec', 'upload/a.json:rec#r1c1'] })
  })

  it('keeps the protocluster level', () => {
    expect(parseSavedExternalSelection({ level: 'protocluster', keys: ['upload/a.json:rec#pc2'] }))
      .toEqual({ level: 'protocluster', keys: ['upload/a.json:rec#pc2'] })
  })

  it('lists regions unless records were listed, and is null for what is not a selection', () => {
    expect(parseSavedExternalSelection({ level: 'other', keys: [] })).toEqual({ level: 'region', keys: [] })
    expect(parseSavedExternalSelection(null)).toBeNull()
    expect(parseSavedExternalSelection({ level: 'region' })).toBeNull()
    expect(parseSavedExternalSelection('upload/a')).toBeNull()
  })
})

describe('protoclusters of external records', () => {
  const regions = [
    { id: 'region_1', region_number: 1, product: ['NRPS', 'terpene'], start: 0, end: 50000 },
    { id: 'region_2', region_number: 2, product: ['lanthipeptide'], start: 80000, end: 100000 }
  ]
  const protoclusterFeature = (number: string | null, location: string, product: string) => ({
    type: 'protocluster',
    location,
    qualifiers: { ...(number ? { protocluster_number: [number] } : {}), product: [product] }
  })

  it('places each protocluster in its region, in order of number', () => {
    const features = [
      { type: 'region', location: '[0:50000](+)', qualifiers: {} },
      protoclusterFeature('3', '[85000:99000](+)', 'lanthipeptide'),
      protoclusterFeature('1', '[0:20000](+)', 'NRPS'),
      protoclusterFeature('2', '[18000:50000](-)', 'terpene'),
      // Outside every region, so it cannot be shown in one
      protoclusterFeature('4', '[60000:70000](+)', 'other')
    ]
    expect(protoclustersOf(features, regions)).toEqual([
      { number: 1, regionId: 'region_1', regionNumber: 1, start: 0, end: 20000, product: ['NRPS'] },
      { number: 2, regionId: 'region_1', regionNumber: 1, start: 18000, end: 50000, product: ['terpene'] },
      { number: 3, regionId: 'region_2', regionNumber: 2, start: 85000, end: 99000, product: ['lanthipeptide'] }
    ])
  })

  it('lists them for every record, and compares them as zoomed-in parts of their region', async () => {
    const data = {
      version: '8.0.0',
      input_file: 'mine.gbk',
      records: [{
        id: 'recA',
        features: [
          { type: 'region', location: '[0:50000](+)', qualifiers: { region_number: ['1'], product: ['NRPS'] } },
          protoclusterFeature('1', '[1000:20000](+)', 'NRPS')
        ]
      }]
    }
    const loaded = useExternalRecords()
    await loaded.setFiles(UPLOAD_SOURCE, [{ name: 'mine.json', type: 'json', file: fileWithText(JSON.stringify(data), 'mine.json') }])

    const [protocluster] = loaded.protoclusters.value
    expect(protocluster).toMatchObject({ key: 'upload/mine.json:recA#pc1', regionId: 'region_1', protoclusterNumber: 1, length: 19000 })
    expect(multiViewItemFromExternalPart(protocluster)).toMatchObject({
      key: 'upload/mine.json:recA#pc1',
      label: 'recA r1 pc1',
      start: 1000,
      end: 20000,
      regionId: 'region_1',
      protoclusterNumber: 1
    })
    expect(multiViewItemFromExternalPart(loaded.regions.value[0])).toMatchObject({ label: 'recA r1', protoclusterNumber: null })
  })
})
