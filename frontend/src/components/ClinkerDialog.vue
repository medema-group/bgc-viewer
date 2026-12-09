<template>
  <AppDialog :open="open" :title="title" width="min(1600px, 100%)" @close="emit('close')">
    <div class="clinker">
      <div class="clinker-bar">
        <p class="clinker-status" role="status">
          <template v-if="state === 'fetching'">Fetching the genes of {{ plural(items.length, unit) }}...</template>
          <template v-else-if="state === 'aligning'">
            Aligning the genes of {{ plural(clusterCount, unit) }}, {{ plural(pairCount, 'pair') }}
            of them; larger selections can take minutes...
          </template>
          <template v-else-if="state === 'done'">
            clinker linked genes of at least 30% identity. In the figure, drag names to reorder,
            click genes to align on them; its panel has more options, and saves the figure.
          </template>
        </p>
        <button v-if="state === 'done'" type="button" class="clinker-action" @click="downloadPage">
          Download page
        </button>
        <button v-if="state === 'error'" type="button" class="clinker-action" @click="run">
          Try again
        </button>
      </div>

      <div v-if="failures.length" class="clinker-error" role="alert">
        <p>Left out {{ failures.length === 1 ? 'an item' : `${failures.length} items` }} whose genes could not be fetched:</p>
        <ul>
          <li v-for="failure in failures" :key="failure.label">{{ failure.label }}: {{ failure.error }}</li>
        </ul>
      </div>
      <p v-if="error" class="clinker-error" role="alert">{{ error }}</p>

      <!-- clinker's page runs in a frame of its own origin, so it can not reach the app -->
      <iframe
        v-if="page"
        class="clinker-frame"
        title="clinker comparison"
        sandbox="allow-scripts allow-downloads allow-modals"
        :srcdoc="page"
      ></iframe>
      <div v-else-if="busy" class="clinker-frame clinker-waiting">
        <LoadingSpinner />
      </div>
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
// The compared items in clinker: their genes are aligned on the backend, and clinker's
// own page of the comparison is shown in a sandboxed frame, with its figure and its
// controls. A comparison is kept for the same items, so reopening shows it again.
import { computed, ref, watch } from 'vue'
import AppDialog from './AppDialog.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import type { MultiViewItem, MultiViewProvider } from '@/services/searchNavigation'
import { clinkerClusters, runClinker } from '@/services/clinker'
import type { ClinkerFailure } from '@/services/clinker'

const props = withDefaults(defineProps<{
  open: boolean
  items: MultiViewItem[]
  /** Fetches the genes of items without a provider of their own. */
  dataProvider?: MultiViewProvider | null
  /** What the items are: 'region', 'protocluster' or 'item'. */
  itemKind?: string
}>(), {
  dataProvider: null,
  itemKind: 'item'
})

const emit = defineEmits<{
  (event: 'close'): void
}>()

type State = 'idle' | 'fetching' | 'aligning' | 'done' | 'error'

const state = ref<State>('idle')
const page = ref('')
const error = ref('')
const failures = ref<ClinkerFailure[]>([])
const clusterCount = ref(0)
/** The items the page or the running comparison is of. */
let comparedKey = ''
let request = 0

const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`
const unit = computed(() => props.itemKind)
const busy = computed(() => state.value === 'fetching' || state.value === 'aligning')
const pairCount = computed(() => clusterCount.value * (clusterCount.value - 1) / 2)
const title = computed(() => `clinker: ${plural(props.items.length, props.itemKind)}`)
const itemsKey = computed(() => props.items.map(item => `${item.key}@${item.entryId}:${item.start}-${item.end}`).join('\n'))

async function run() {
  const current = ++request
  comparedKey = itemsKey.value
  page.value = ''
  error.value = ''
  failures.value = []
  state.value = 'fetching'
  try {
    const { clusters, failures: failed } = await clinkerClusters(props.items, props.dataProvider)
    if (current !== request) return
    failures.value = failed
    if (clusters.length < 2) throw new Error('clinker needs the genes of at least two items to compare')
    clusterCount.value = clusters.length
    state.value = 'aligning'
    const html = await runClinker(clusters)
    if (current !== request) return
    page.value = html
    state.value = 'done'
  } catch (e: any) {
    if (current !== request) return
    error.value = e?.response?.data?.error || e?.message || 'clinker failed'
    state.value = 'error'
    // A failed comparison is run again on the next opening
    comparedKey = ''
  }
}

// Opened for other items than those compared, it compares these
watch(() => props.open, open => {
  if (open && itemsKey.value !== comparedKey) void run()
}, { immediate: true })

/** clinker's page as a file, to open without the viewer. */
function downloadPage() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([page.value], { type: 'text/html' }))
  link.download = 'clinker.html'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 0)
}
</script>

<style scoped>
.clinker {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 18px 16px;
}

.clinker-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 28px;
}

.clinker-status {
  flex: 1;
  margin: 0;
  color: #52616d;
  font-size: 12px;
}

.clinker-action {
  flex-shrink: 0;
  padding: 4px 10px;
  border: 1px solid #b9c5cc;
  border-radius: 4px;
  background: #fff;
  color: #263442;
  cursor: pointer;
  font-size: 12px;
}

.clinker-action:hover {
  background: #edf2f5;
}

.clinker-error {
  margin: 0;
  color: #b3261e;
  font-size: 12px;
}

.clinker-error p,
.clinker-error ul {
  margin: 0;
}

.clinker-frame {
  width: 100%;
  height: min(72vh, 820px);
  border: 1px solid #dce3e8;
  border-radius: 4px;
}

.clinker-waiting {
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
