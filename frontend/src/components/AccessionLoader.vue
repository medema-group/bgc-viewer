<template>
  <div class="accession-section">
    <h3>Load from {{ sourceConfig.name }}</h3>
    <p class="help-text">
      Enter a {{ sourceConfig.idDescription }} from
      <a :href="sourceConfig.homepage" target="_blank" rel="noopener noreferrer">{{ sourceConfig.name }}</a>
    </p>

    <p v-if="apiConnection.state === 'unavailable'" class="help-text">
      Entries are fetched through an API, and none is connected.
    </p>

    <form class="accession-form" @submit.prevent="submit">
      <input
        v-model="accession"
        type="text"
        class="accession-input"
        :placeholder="`e.g. ${sourceConfig.example}`"
        :aria-label="`${sourceConfig.name} ${sourceConfig.idDescription}`"
      />
      <button
        type="submit"
        class="load-btn"
        :disabled="apiConnection.state === 'unavailable' || !accession.trim() || pending.includes(accession.trim())"
      >
        Add
      </button>
    </form>

    <div v-if="error" class="error-message" role="alert">
      {{ error }}
    </div>

    <div v-for="acc in pending" :key="acc" class="loading-message">
      <div class="spinner"></div>
      <span>Loading {{ acc }}...</span>
    </div>

    <div v-if="entries.length" class="entries">
      <div class="entries-header">
        <h4>Entries ({{ entries.length }})</h4>
        <button type="button" class="remove-all-btn" @click="removeAll">Remove all</button>
      </div>
      <ul class="entry-list">
        <li v-for="entry in entries" :key="entry.accession" class="entry">
          <span class="entry-accession">{{ entry.accession }}</span>
          <a :href="sourceConfig.entryUrl(entry.accession)" target="_blank" rel="noopener noreferrer">View on {{ sourceConfig.name }}</a>
          <button
            type="button"
            class="remove-btn"
            :aria-label="`Remove ${entry.accession}`"
            :title="`Remove ${entry.accession}`"
            @click="remove(entry.accession)"
          >
            &times;
          </button>
        </li>
      </ul>
      <p class="storage-info">Entries are kept in browser storage and load again with the page.</p>
    </div>
  </div>
</template>

<script setup lang="ts">
// Entries fetched by ID from an online database, such as antiSMASH DB or MIBiG. Each
// entry is added to the list of this source, kept in browser storage like uploaded
// files, and the whole list is sent on every change. An entry that is added, also one
// that was there already, is sent to be selected.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { apiConnection, apiSettled, apiUrl } from '@/services/api'
import { EXTERNAL_SOURCES } from '@/services/externalSources'
import { fileStorage } from '@/services/fileStorage'
import type { LoadedFile } from '@/composables/useExternalRecords'

export interface AccessionLoadOptions {
  /** The name of the file whose records to select. */
  select?: string
}

const props = withDefaults(defineProps<{
  /** Key of the external source to load from. */
  source: string
  /** Accessions to add on startup, e.g. from the ?mibig= URL parameter. */
  addAccessions?: string[]
}>(), {
  addAccessions: () => []
})

const emit = defineEmits<{
  (event: 'files-loaded', files: LoadedFile[], options: AccessionLoadOptions): void
}>()

interface Entry extends LoadedFile {
  accession: string
}

const sourceConfig = (EXTERNAL_SOURCES as Record<string, any>)[props.source]
const accession = ref('')
const entries = ref<Entry[]>([])
/** The accessions being fetched. */
const pending = ref<string[]>([])
const error = ref('')
const controllers = new Set<AbortController>()

const fileName = (acc: string) => `${acc}.json`
const accessionOf = (name: string) => name.replace(/\.json$/i, '')
const files = (): LoadedFile[] => entries.value.map(({ name, type, file }) => ({ name, type, file }))

function send(select?: string) {
  emit('files-loaded', files(), select ? { select: fileName(select) } : {})
}

async function save() {
  try {
    await fileStorage.saveFiles(files(), props.source)
  } catch (err) {
    console.error(`Failed to save the ${sourceConfig.name} entries to browser storage:`, err)
  }
}

async function fetchEntry(acc: string): Promise<Entry> {
  const controller = new AbortController()
  controllers.add(controller)
  try {
    // Fetched via the backend, as the external sources don't allow cross-origin requests
    await apiSettled()
    if (apiConnection.state === 'unavailable') throw new Error(`Could not load ${acc}, as no API is connected`)
    const response = await fetch(apiUrl(`/api/${props.source}/${acc}`), { signal: controller.signal })
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new Error(body.error || `Failed to fetch ${acc} (HTTP ${response.status})`)
    }
    // Wrapped as a File, so it goes the way of uploaded files
    const blob = await response.blob()
    const name = fileName(acc)
    return { accession: acc, name, type: 'json', file: new File([blob], name, { type: 'application/json' }) }
  } finally {
    controllers.delete(controller)
  }
}

/** Add an entry, fetched unless it is in the list already, and select it. Returns whether it is there. */
async function add(acc: string): Promise<boolean> {
  if (!sourceConfig.pattern.test(acc)) {
    error.value = `Invalid ${sourceConfig.idDescription}: ${acc} (expected e.g. ${sourceConfig.example})`
    return false
  }
  error.value = ''
  if (entries.value.some(entry => entry.accession === acc)) {
    send(acc)
    return true
  }
  if (pending.value.includes(acc)) return true
  pending.value = [...pending.value, acc]
  try {
    const entry = await fetchEntry(acc)
    // It may have been added meanwhile, from the URL and the form at once
    if (!entries.value.some(other => other.accession === acc)) entries.value = [...entries.value, entry]
    send(acc)
    await save()
    return true
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return false
    console.error(`Failed to load from ${sourceConfig.name}:`, err)
    // fetch() throws a TypeError on network failures
    error.value = err instanceof TypeError ? `Could not reach the server to load ${acc}` : (err as Error).message
    return false
  } finally {
    pending.value = pending.value.filter(other => other !== acc)
  }
}

async function submit() {
  const acc = accession.value.trim()
  if (acc && await add(acc) && accession.value.trim() === acc) accession.value = ''
}

function remove(acc: string) {
  entries.value = entries.value.filter(entry => entry.accession !== acc)
  error.value = ''
  send()
  void save()
}

function removeAll() {
  entries.value = []
  error.value = ''
  send()
  void save()
}

onMounted(async () => {
  try {
    const stored: Entry[] = (await fileStorage.loadFiles(props.source)).map((file: LoadedFile) => ({
      accession: accessionOf(file.name),
      name: file.name,
      type: file.type,
      file: file.file
    }))
    // Before any added while they were read
    entries.value = [...stored, ...entries.value.filter(entry => !stored.some(other => other.accession === entry.accession))]
  } catch (err) {
    console.error(`Failed to restore the ${sourceConfig.name} entries:`, err)
  }
  if (entries.value.length) send()
  for (const acc of props.addAccessions) await add(acc)
})

onBeforeUnmount(() => {
  controllers.forEach(controller => controller.abort())
})
</script>

<style scoped>
.accession-section {
  padding: 15px;
  border-bottom: 1px solid #e0e0e0;
  flex: 1; /* Take available space */
  min-height: 0; /* Allow shrinking */
  overflow-y: auto; /* Keep messages reachable when the sidebar section is short */
}

.accession-section h3 {
  margin: 0 0 8px 0;
  font-size: 16px;
  color: #2c3e50;
}

.help-text {
  margin: 0 0 15px 0;
  font-size: 13px;
  color: #666;
}

.help-text a {
  color: #1976d2;
  text-decoration: none;
}

.help-text a:hover {
  text-decoration: underline;
}

.accession-form {
  display: flex;
  gap: 8px;
}

.accession-input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  font-size: 14px;
  color: #2c3e50;
  border: 1px solid #ccc;
  border-radius: 4px;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.accession-input:focus {
  outline: none;
  border-color: #1976d2;
  box-shadow: 0 0 0 3px rgba(25, 118, 210, 0.1);
}

.load-btn {
  padding: 8px 20px;
  background-color: #1976d2;
  color: white;
  border: none;
  border-radius: 4px;
  font-size: 14px;
  cursor: pointer;
  transition: background-color 0.2s;
}

.load-btn:hover:not(:disabled) {
  background-color: #1565c0;
}

.load-btn:disabled {
  background-color: #90caf9;
  cursor: not-allowed;
}

.error-message {
  margin-top: 12px;
  padding: 10px;
  background-color: #ffebee;
  border-left: 4px solid #f44336;
  color: #c62828;
  font-size: 13px;
  border-radius: 4px;
}

.loading-message {
  margin-top: 12px;
  padding: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  background-color: #e3f2fd;
  border-radius: 4px;
  font-size: 13px;
  color: #1976d2;
}

.entries {
  margin-top: 16px;
}

.entries-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 8px;
  border-bottom: 1px solid #e0e0e0;
  margin-bottom: 8px;
}

.entries-header h4 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: #2c3e50;
}

.remove-all-btn {
  padding: 4px 12px;
  background-color: #ffebee;
  color: #f44336;
  border: 1px solid #ffcdd2;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}

.remove-all-btn:hover {
  background-color: #ffcdd2;
  border-color: #f44336;
}

.entry-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  background: #fff;
  font-size: 13px;
}

.entry-accession {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 500;
  color: #2c3e50;
}

.entry a {
  font-size: 12px;
  color: #1976d2;
  text-decoration: none;
  white-space: nowrap;
}

.entry a:hover {
  text-decoration: underline;
}

.remove-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #999;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  flex-shrink: 0;
}

.remove-btn:hover {
  background-color: #ffebee;
  color: #f44336;
}

.remove-btn:focus-visible,
.remove-all-btn:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.storage-info {
  margin: 12px 0 0;
  font-size: 12px;
  color: #666;
}

.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid #1976d2;
  border-top-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
