<template>
  <MiniWindow
    :label="label"
    :compact="compact"
    :viewing="viewing"
    :active="active"
    editable-label
    closable
    @expand="emit('expand')"
    @minimize="emit('minimize')"
    @close="emit('close')"
    @update:label="emit('update:label', $event)"
  >
    <template #summary>{{ compactSummary }}</template>
    <template #count>{{ compactCount }}</template>

    <template #actions>
      <button
        type="button"
        class="icon-button"
        title="Duplicate: open a copy of this search in a new window"
        aria-label="Duplicate"
        @click="emit('duplicate')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
          <path d="M10.5 3.5v-.8a.7.7 0 0 0-.7-.7H3.2a.7.7 0 0 0-.7.7v6.6a.7.7 0 0 0 .7.7h.8" />
        </svg>
      </button>
    </template>

    <SearchPanel
      :search="search"
      :can-choose-index="canChooseIndex"
      :no-api="noApi"
      :can-choose-api="canChooseApi"
      @open-index="emit('open-index')"
      @open-api="emit('open-api')"
    />

    <section v-if="state.schema || state.response" class="results-section" aria-label="Search results">
      <div v-if="state.response" class="results">
        <SearchResultsTable
          :level="state.searchedLevel"
          :response="state.response"
          :page="state.page"
          :per-page="PAGE_SIZE"
          :sort="state.sort"
          :sortable-fields="search.sortableFields.value"
          :selected-hits="state.selectedHits"
          :loading="state.loading"
          @select="(hits, options) => emit('select-hits', hits, options)"
          @page="search.goToPage"
          @sort="search.setSort"
        />
      </div>
      <p v-else class="empty-note">{{ state.loading ? 'Searching...' : 'Run the search to list its results here.' }}</p>
    </section>
  </MiniWindow>
</template>

<script setup lang="ts">
// A search window: the query builder with the results of its search below it.
// Compact, it shows what was searched and how much matched.
import type { SelectOptions } from '@/composables/useRowSelection'
import { computed } from 'vue'
import MiniWindow from './MiniWindow.vue'
import SearchPanel from './SearchPanel.vue'
import SearchResultsTable from './SearchResultsTable.vue'
import { PAGE_SIZE, type AdvancedSearch, type SearchHit } from '@/composables/useAdvancedSearch'
import { describeCondition, summarizeRows, summaryText, type FilterRow } from '@/services/filterRows'

const props = withDefaults(defineProps<{
  search: AdvancedSearch
  label: string
  compact?: boolean
  /** Whether the viewer shows one of this window's results. */
  viewing?: boolean
  /** Whether this is the card of the window that is open at normal size. */
  active?: boolean
  /** Whether the index can be chosen here, which public mode does not allow. */
  canChooseIndex?: boolean
  /** Why there is no API to search, if there is none. */
  noApi?: string
  /** Whether another API can be chosen here. */
  canChooseApi?: boolean
}>(), {
  compact: false,
  viewing: false,
  active: false,
  canChooseIndex: false,
  noApi: '',
  canChooseApi: false
})

const emit = defineEmits<{
  (event: 'expand'): void
  (event: 'minimize'): void
  (event: 'close'): void
  (event: 'duplicate'): void
  (event: 'update:label', label: string): void
  (event: 'select-hits', hits: SearchHit[], options: SelectOptions): void
  (event: 'open-index'): void
  (event: 'open-api'): void
}>()

const state = props.search.state

const describe = (rows: FilterRow[]) => {
  const fields = new Map(props.search.builderFields.value.map(field => [field.name, field]))
  return summaryText(summarizeRows(rows, condition => describeCondition(condition, fields)))
}

// What the shown results were searched for; before a search, what the builder asks
const compactSummary = computed(() => {
  if (props.noApi) return 'No API to search'
  if (state.searchedRows) return describe(state.searchedRows) || 'Everything'
  if (!state.schema && !state.schemaLoading) return state.schemaError ? state.schemaError.message : 'No index is open'
  return describe(state.rows) || 'No conditions yet'
})

const compactCount = computed(() => {
  if (state.loading) return 'Searching...'
  if (state.error) return 'Search failed'
  if (!state.response) return 'Not searched yet'
  const { total } = state.response
  // The total counts protoclusters at that level and regions otherwise, records included
  const unit = state.searchedLevel === 'protocluster' ? 'protocluster' : 'region'
  const units = `${unit}${total === 1 ? '' : 's'}`
  const selected = state.selectedHits.length
  if (selected === 0) return `${total.toLocaleString()} matching ${units}`
  // Selected records are not counted among the regions
  if (state.searchedLevel === 'record') {
    return `${total.toLocaleString()} matching ${units} · ${selected} record${selected === 1 ? '' : 's'} selected`
  }
  return `${selected.toLocaleString()} of ${total.toLocaleString()} ${units} selected`
})
</script>

<style scoped>
/* The query form's bottom padding is the gap above the results */
.results {
  padding: 0 14px 14px;
}

.empty-note {
  margin: 0;
  padding: 18px 14px;
  color: #52616d;
  font-size: 13px;
  text-align: center;
}

</style>
