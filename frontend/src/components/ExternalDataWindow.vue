<template>
  <MiniWindow
    label="External data"
    :compact="compact"
    :viewing="viewing"
    :active="active"
    @expand="emit('expand')"
    @minimize="emit('minimize')"
  >
    <template #summary>{{ sources || (loading ? 'Loading...' : 'Nothing loaded yet') }}</template>
    <template #count>{{ error ? 'Loading failed' : empty ? 'Files, antiSMASH DB or MIBiG' : compactCount }}</template>

    <template #actions>
      <button type="button" class="text-button" @click="emit('load')">Load data...</button>
    </template>

    <div class="external-body">
      <div v-if="!empty" class="results-bar">
        <h3>{{ count }}</h3>
        <LevelToggle :model-value="level" :levels="['protocluster', 'region', 'record']" @update:model-value="emit('update:level', $event)" />
      </div>
      <p v-if="empty" class="empty-note">
        Load records from your own files, or fetch them from antiSMASH DB or MIBiG, to view
        and compare them beside the search results.
      </p>
      <ExternalRecordsList
        v-else
        :records="records"
        :regions="regions"
        :protoclusters="protoclusters"
        :level="level"
        :selected-keys="selectedKeys"
        :loading="loading"
        :error="error"
        @select="emit('select', $event)"
        @select-parts="(parts, options) => emit('select-parts', parts, options)"
        @remove-source="emit('remove-source', $event)"
      />
    </div>
  </MiniWindow>
</template>

<script setup lang="ts">
// The window of the external records, loaded beside the index, from files or external
// databases, listed by protocluster, by region or by record. Compact, it shows where
// the records came from and how many there are.
import { computed } from 'vue'
import LevelToggle from './LevelToggle.vue'
import ExternalRecordsList from './ExternalRecordsList.vue'
import MiniWindow from './MiniWindow.vue'
import type {
  ExternalLevel,
  ExternalPart,
  ExternalProtocluster,
  ExternalRecord,
  ExternalRegion
} from '@/composables/useExternalRecords'
import type { SelectOptions } from '@/composables/useRowSelection'

const props = withDefaults(defineProps<{
  records: ExternalRecord[]
  regions?: ExternalRegion[]
  protoclusters?: ExternalProtocluster[]
  level?: ExternalLevel
  /** Keys of the selected record, or of the selected regions or protoclusters in the order they were selected. */
  selectedKeys?: string[]
  loading?: boolean
  error?: string | null
  compact?: boolean
  /** Whether the viewer shows one of these records. */
  viewing?: boolean
  /** Whether this is the card of the window that is open at normal size. */
  active?: boolean
}>(), {
  regions: () => [],
  protoclusters: () => [],
  level: 'region',
  selectedKeys: () => [],
  loading: false,
  error: null,
  compact: false,
  viewing: false,
  active: false
})

const emit = defineEmits<{
  (event: 'expand'): void
  (event: 'minimize'): void
  (event: 'load'): void
  (event: 'update:level', level: ExternalLevel): void
  (event: 'select', record: ExternalRecord): void
  (event: 'select-parts', parts: ExternalPart[], options: SelectOptions): void
  (event: 'remove-source', source: string): void
}>()

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

const count = computed(() => [
  plural(props.records.length, 'record'),
  plural(props.regions.length, 'region'),
  plural(props.protoclusters.length, 'protocluster')
].join(' · '))

// On the card, with how many are selected, as the search windows' cards say
const compactCount = computed(() => {
  const keys = new Set(props.selectedKeys)
  const protoclusters = props.protoclusters.filter(protocluster => keys.has(protocluster.key)).length
  if (protoclusters > 0) {
    return `${protoclusters.toLocaleString()} of ${plural(props.protoclusters.length, 'protocluster')} selected`
  }
  const regions = props.regions.filter(region => keys.has(region.key)).length
  if (regions > 0) return `${regions.toLocaleString()} of ${plural(props.regions.length, 'region')} selected`
  const records = props.records.filter(record => keys.has(record.key)).length
  if (records > 0) return `${count.value} · ${plural(records, 'record')} selected`
  return count.value
})

const empty = computed(() => props.records.length === 0 && !props.loading && !props.error)

const sources = computed(() => [...new Set(props.records.map(record => record.sourceLabel))].join(', '))
</script>

<style scoped>
.text-button {
  height: 28px;
  padding: 0 10px;
  border: 1px solid #aebbc4;
  border-radius: 4px;
  background: #fff;
  color: #30434f;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
}

.text-button:hover {
  background: #edf2f5;
}

.text-button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.external-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 14px 14px;
}

/* The window body scrolls, so the list needs no scroll box of its own */
.external-body :deep(.table-scroll) {
  max-height: none;
}

.empty-note {
  margin: 0;
  color: #5b6b76;
  font-size: 13px;
}

.results-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
}

.results-bar h3 {
  margin: 0;
  color: #263442;
  font-size: 14px;
}
</style>
