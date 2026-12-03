/**
 * Keeps the files of the external data in IndexedDB, so they load again after a page
 * refresh: uploaded files, and entries fetched from antiSMASH DB or MIBiG. Each source
 * keeps its own files; files stored before sources were told apart are uploads.
 */

const DB_NAME = 'bgc-viewer-files'
// Version 2 tells the files of each source apart
const DB_VERSION = 2
const STORE_NAME = 'uploaded-files'
const SOURCE_INDEX = 'source'

/** The source of files stored before sources were told apart. */
const DEFAULT_SOURCE = 'upload'

class FileStorageService {
  constructor() {
    this.db = null
    /** How many saves each source was asked for, so only the last one is written. */
    this.saves = new Map()
  }

  /**
   * Initialize the IndexedDB database
   */
  async init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        this.db = request.result
        resolve(this.db)
      }

      request.onupgradeneeded = (event) => {
        const db = event.target.result
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? event.target.transaction.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
        if (!store.indexNames.contains('timestamp')) {
          store.createIndex('timestamp', 'timestamp', { unique: false })
        }
        if (!store.indexNames.contains(SOURCE_INDEX)) {
          store.createIndex(SOURCE_INDEX, 'source', { unique: false })
          // The files stored before are uploads
          const cursorRequest = store.openCursor()
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result
            if (!cursor) return
            if (!cursor.value.source) cursor.update({ ...cursor.value, source: DEFAULT_SOURCE })
            cursor.continue()
          }
        }
      }
    })
  }

  /**
   * Replace the stored files of one source.
   * @param {Array} files - file info objects ({ name, type, file, recordCount? })
   * @param {string} source - the source they belong to
   */
  async saveFiles(files, source = DEFAULT_SOURCE) {
    // Saves of one source can finish reading their files out of order: one that a later
    // save overtakes is dropped, or it would bring back files the later one removed
    const save = (this.saves.get(source) ?? 0) + 1
    this.saves.set(source, save)
    if (!this.db) await this.init()

    // Read all files before the transaction starts, as it ends when it waits on anything else
    const fileRecords = await Promise.all(
      files.map(async (fileInfo) => ({
        source,
        name: fileInfo.name,
        size: fileInfo.file.size,
        type: fileInfo.file.type,
        lastModified: fileInfo.file.lastModified,
        recordCount: fileInfo.recordCount,
        fileType: fileInfo.type,
        arrayBuffer: await fileInfo.file.arrayBuffer(),
        timestamp: Date.now()
      }))
    )
    if (this.saves.get(source) !== save) return

    // One transaction, so saves of different sources can't interleave
    const transaction = this.db.transaction([STORE_NAME], 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    const keysRequest = store.index(SOURCE_INDEX).getAllKeys(source)
    keysRequest.onsuccess = () => {
      keysRequest.result.forEach(key => store.delete(key))
      fileRecords.forEach(record => store.add(record))
    }

    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  }

  /**
   * Load the stored files of one source, in the order they were saved.
   * @returns {Array} file info objects with reconstructed File objects
   */
  async loadFiles(source = DEFAULT_SOURCE) {
    if (!this.db) await this.init()

    const transaction = this.db.transaction([STORE_NAME], 'readonly')
    const request = transaction.objectStore(STORE_NAME).index(SOURCE_INDEX).getAll(source)

    return new Promise((resolve, reject) => {
      request.onsuccess = () => {
        // In the order they were added
        const records = request.result.sort((a, b) => a.id - b.id)
        resolve(records.map((record, index) => ({
          id: index + 1,
          name: record.name,
          size: this.formatFileSize(record.size),
          recordCount: record.recordCount,
          file: new File([record.arrayBuffer], record.name, {
            type: record.type,
            lastModified: record.lastModified
          }),
          type: record.fileType
        })))
      }
      request.onerror = () => reject(request.error)
    })
  }

  /**
   * Remove the stored files of one source.
   */
  async clearFiles(source = DEFAULT_SOURCE) {
    return this.saveFiles([], source)
  }

  /**
   * Whether one source has stored files.
   */
  async hasStoredFiles(source = DEFAULT_SOURCE) {
    if (!this.db) await this.init()

    const transaction = this.db.transaction([STORE_NAME], 'readonly')
    const request = transaction.objectStore(STORE_NAME).index(SOURCE_INDEX).count(source)

    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result > 0)
      request.onerror = () => reject(request.error)
    })
  }

  formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }
}

// Export a singleton instance
export const fileStorage = new FileStorageService()
