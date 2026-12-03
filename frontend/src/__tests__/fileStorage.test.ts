import { afterEach, describe, expect, it } from 'vitest'
import { fileStorage } from '@/services/fileStorage'

/**
 * Saving the files of a source, in a stand-in for IndexedDB that keeps what each
 * transaction writes, and runs a transaction's requests as soon as they are made.
 */
function fakeDatabase() {
  const stored: { id: number, source: string, name: string }[] = []
  let nextId = 1
  return {
    stored,
    transaction() {
      const transaction: Record<string, any> = {}
      const store = {
        index: () => ({
          getAllKeys(source: string) {
            const request: Record<string, any> = {}
            queueMicrotask(() => {
              request.result = stored.filter(record => record.source === source).map(record => record.id)
              request.onsuccess()
              queueMicrotask(() => transaction.oncomplete())
            })
            return request
          }
        }),
        delete(id: number) { stored.splice(stored.findIndex(record => record.id === id), 1) },
        add(record: { source: string, name: string }) { stored.push({ ...record, id: nextId++ }) }
      }
      transaction.objectStore = () => store
      return transaction
    }
  }
}

// A file whose contents are read when `read` is called
function slowFile(name: string) {
  let read!: () => void
  const file = {
    size: 1,
    type: 'text/plain',
    lastModified: 0,
    arrayBuffer: () => new Promise<ArrayBuffer>(resolve => { read = () => resolve(new ArrayBuffer(1)) })
  }
  return { info: { name, type: 'genbank', file }, read: () => read() }
}

describe('fileStorage', () => {
  const service = fileStorage as any

  afterEach(() => {
    service.db = null
    service.saves = new Map()
  })

  it('does not write a save that a later save of its source overtook', async () => {
    const db = fakeDatabase()
    service.db = db
    const first = slowFile('first.gbk')
    const second = slowFile('second.gbk')

    // The second save, which removed the first file, is written before the first save read it
    const firstSave = fileStorage.saveFiles([first.info], 'upload')
    const secondSave = fileStorage.saveFiles([second.info], 'upload')
    second.read()
    await secondSave
    first.read()
    await firstSave

    expect(db.stored.map(record => record.name)).toEqual(['second.gbk'])
  })

  it('writes the saves of other sources', async () => {
    const db = fakeDatabase()
    service.db = db
    const upload = slowFile('upload.gbk')
    const mibig = slowFile('BGC0000001.json')

    const uploadSave = fileStorage.saveFiles([upload.info], 'upload')
    const mibigSave = fileStorage.saveFiles([mibig.info], 'mibig')
    mibig.read()
    await mibigSave
    upload.read()
    await uploadSave

    expect(db.stored.map(record => record.name).sort()).toEqual(['BGC0000001.json', 'upload.gbk'])
  })
})
