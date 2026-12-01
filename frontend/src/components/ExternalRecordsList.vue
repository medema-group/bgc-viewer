<template>
  <div class="external-records">
    <p v-if="loading" class="loading-note">Loading...</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="table-scroll">
      <table v-if="level !== 'record'">
        <thead>
          <tr>
            <th scope="col" class="pick">
              <input
                type="checkbox"
                :checked="shownState === 'all'"
                :indeterminate="shownState === 'some'"
                :disabled="parts.length === 0"
                :title="shownState === 'all' ? `Deselect all ${partsName}` : `Select all ${partsName}`"
                :aria-label="`Select all ${partsName}`"
                @change="toggleShown"
              >
            </th>
            <th scope="col">Record</th>
            <th scope="col" class="number">Region</th>
            <th v-if="byProtocluster" scope="col" class="number">Protocluster</th>
            <th scope="col" class="number">Length (kb)</th>
            <th scope="col">Products</th>
            <th scope="col">Source</th>
            <th scope="col">File</th>
            <th scope="col"><span class="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(part, index) in parts"
            :key="part.key"
            :class="{ selected: isSelected(part) }"
            :aria-selected="isSelected(part)"
            tabindex="0"
            @click="handleRowClick(part, index, $event)"
            @keydown.enter="selectOnly(part, index)"
            @keydown.space.prevent="handleSpace(part, index)"
          >
            <td class="pick" @click.stop.self="handleCheckboxCellClick(part, index, $event)">
              <input
                type="checkbox"
                :checked="isSelected(part)"
                :aria-label="`Select ${partName(part)}`"
                tabindex="-1"
                @click.stop="handleCheckboxClick(part, index, $event)"
              >
            </td>
            <td>{{ part.record.recordId }}</td>
            <td class="number">{{ part.regionNumber }}</td>
            <td v-if="byProtocluster" class="number">{{ protoclusterNumberOf(part) }}</td>
            <td class="number">{{ formatKilobases(part.length) }}</td>
            <td :title="part.product.join(', ')">{{ part.product.join(', ') }}</td>
            <td>{{ part.record.sourceLabel }}</td>
            <td class="muted" :title="part.record.filename">{{ part.record.filename }}</td>
            <td class="remove">
              <button
                v-if="startsSource(partRecords, index)"
                type="button"
                :aria-label="`Remove ${part.record.sourceLabel} records`"
                :title="`Remove ${part.record.sourceLabel} records`"
                @click.stop="emit('remove-source', part.record.source)"
              >
                &times;
              </button>
            </td>
          </tr>
          <tr v-if="parts.length === 0 && !loading">
            <td :colspan="byProtocluster ? 9 : 8" class="empty">The external records have no {{ partsName }}.</td>
          </tr>
        </tbody>
      </table>
      <table v-else>
        <thead>
          <tr>
            <th scope="col">Record</th>
            <th scope="col">Source</th>
            <th scope="col">File</th>
            <th scope="col">Description</th>
            <th scope="col" class="number">Regions</th>
            <th scope="col" class="number">Protoclusters</th>
            <th scope="col" class="number">Features</th>
            <th scope="col"><span class="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(record, index) in records"
            :key="record.key"
            :class="{ selected: selectedKeys.includes(record.key) }"
            tabindex="0"
            @click="emit('select', record)"
            @keydown.enter="emit('select', record)"
          >
            <td>{{ record.recordId }}</td>
            <td>{{ record.sourceLabel }}</td>
            <td class="muted" :title="record.filename">{{ record.filename }}</td>
            <td :title="record.description">{{ record.description }}</td>
            <td class="number">{{ record.regionCount.toLocaleString() }}</td>
            <td class="number">{{ record.protoclusters.length.toLocaleString() }}</td>
            <td class="number">{{ record.featureCount.toLocaleString() }}</td>
            <td class="remove">
              <button
                v-if="startsSource(records, index)"
                type="button"
                :aria-label="`Remove ${record.sourceLabel} records`"
                :title="`Remove ${record.sourceLabel} records`"
                @click.stop="emit('remove-source', record.source)"
              >
                &times;
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
// Records loaded from files or external databases, beside the index search, as a
// list of records, of their regions or of their protoclusters. Uploaded files are
// removed in the load dialog, where they were added. One record is selected at a time;
// regions and protoclusters are selected like search results, several to compare them
// (see useRowSelection).
import { computed } from 'vue'
import { useRowSelection, type SelectOptions } from '@/composables/useRowSelection'
import type { SearchLevel } from '@/services/dataProviders/types'
import {
  UPLOAD_SOURCE,
  protoclusterNumberOf,
  type ExternalPart,
  type ExternalProtocluster,
  type ExternalRecord,
  type ExternalRegion
} from '@/composables/useExternalRecords'
import { formatKilobases } from '@/utils/format'

const props = withDefaults(defineProps<{
  records: ExternalRecord[]
  regions?: ExternalRegion[]
  protoclusters?: ExternalProtocluster[]
  level?: SearchLevel
  /** Keys of the selected record, or of the selected regions or protoclusters in the order they were selected. */
  selectedKeys?: string[]
  loading?: boolean
  error?: string | null
}>(), {
  regions: () => [],
  protoclusters: () => [],
  level: 'record',
  selectedKeys: () => [],
  loading: false,
  error: null
})

const emit = defineEmits<{
  (event: 'select', record: ExternalRecord): void
  /** The new selection of regions or protoclusters, and whether it replaces other windows' selections. */
  (event: 'select-parts', parts: ExternalPart[], options: SelectOptions): void
  (event: 'remove-source', source: string): void
}>()

const byProtocluster = computed(() => props.level === 'protocluster')
/** The rows of the region or protocluster list. */
const parts = computed<ExternalPart[]>(() => byProtocluster.value ? props.protoclusters : props.regions)
const partsName = computed(() => byProtocluster.value ? 'protoclusters' : 'regions')
const partRecords = computed(() => parts.value.map(part => part.record))

const partName = (part: ExternalPart) => {
  const protocluster = protoclusterNumberOf(part)
  return protocluster == null
    ? `${part.record.recordId} region ${part.regionNumber}`
    : `${part.record.recordId} protocluster ${protocluster}`
}

// Only those of the level shown, so selecting rows replaces any of another level
const selectedParts = computed(() => {
  const byKey = new Map(parts.value.map(part => [part.key, part]))
  return props.selectedKeys.map(key => byKey.get(key)).filter((part): part is ExternalPart => Boolean(part))
})

const {
  isSelected,
  selectOnly,
  handleRowClick,
  handleSpace,
  handleCheckboxClick,
  handleCheckboxCellClick,
  shownState,
  toggleShown
} = useRowSelection<ExternalPart>({
  rows: () => parts.value,
  selected: () => selectedParts.value,
  keyOf: part => part.key,
  multi: () => true,
  select: (selected, options) => emit('select-parts', selected, options)
})

/** Whether the row at `index` is the first of a downloaded source, which carries its remove button. */
function startsSource(rows: ExternalRecord[], index: number) {
  const { source } = rows[index]
  return source !== UPLOAD_SOURCE && rows.findIndex(row => row.source === source) === index
}
</script>

<style scoped>
.external-records {
  border: 1px solid #dce3e8;
  border-radius: 6px;
}

.loading-note {
  margin: 0;
  padding: 7px 8px;
  color: #687681;
  font-size: 12px;
}

.error {
  margin: 0;
  padding: 9px 8px;
  background: #fff3f2;
  color: #a1261d;
  font-size: 12px;
}

.table-scroll {
  max-height: 420px;
  overflow: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

th {
  position: sticky;
  top: 0;
  padding: 7px 8px;
  border-bottom: 1px solid #dce3e8;
  background: #f6f8f9;
  color: #40525e;
  font-weight: 700;
  text-align: left;
  white-space: nowrap;
}

td {
  max-width: 280px;
  padding: 6px 8px;
  overflow: hidden;
  border-bottom: 1px solid #edf2f5;
  color: #263442;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* As in the search results: narrow, right-aligned number columns. */
.number {
  width: 1%;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.muted {
  color: #687681;
}

tbody tr {
  cursor: pointer;
}

tbody tr:hover,
tbody tr:focus-visible {
  background: #f3f7fa;
  outline: none;
}

tbody tr.selected {
  background: #e3f0fa;
}

.pick {
  width: 1%;
  padding-right: 0;
}

.pick input {
  display: block;
  margin: 0;
  cursor: pointer;
}

td.remove {
  width: 30px;
  padding: 0 4px;
}

td.empty {
  padding: 24px;
  color: #687681;
  cursor: default;
  text-align: center;
}

td.remove button {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #687681;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}

td.remove button:hover {
  background: #fff3f2;
  color: #a1261d;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
</style>
