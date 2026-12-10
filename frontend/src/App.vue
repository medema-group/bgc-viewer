<template>
  <div class="app-container">
    <!-- Header spanning full width -->
    <header class="app-header">
      <h1>BGC Viewer</h1>
      <div class="header-actions">
        <button
          v-if="!isPublicMode"
          type="button"
          class="header-button"
          :title="selectedIndexPath || 'No index open'"
          @click="indexDialogOpen = true"
        >
          Index<span v-if="indexName" class="header-button-detail">{{ indexName }}</span>
        </button>
        <button
          v-if="apiConnection.allowCustom"
          type="button"
          class="header-button"
          :title="apiConnection.error || apiConnection.url || 'The default API'"
          @click="apiDialogOpen = true"
        >
          API<span class="header-button-detail">{{ apiName }}</span>
        </button>
      </div>
      <div class="header-tools">
        <div class="version-info">
          Viewer v{{ FRONTEND_VERSION }} ·
          <span v-if="apiConnection.state === 'connected'" :title="`Provided by BGC Viewer backend v${apiConnection.backendVersion}`">API v{{ apiConnection.apiVersion }}</span>
          <span v-else-if="apiConnection.state === 'connecting'">Connecting...</span>
          <span v-else :title="apiConnection.error">No API</span>
        </div>
        <nav class="header-links">
          •<a href="https://medema-group.github.io/bgc-viewer/" target="_blank" rel="noopener noreferrer">Docs</a>
          •<a href="https://research-software-directory.org/projects/big-views" target="_blank" rel="noopener noreferrer">Project</a>
          •<a href="https://github.com/medema-group/bgc-viewer" target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
      </div>
    </header>

    <!-- Main flow: search windows and external data beside the one viewer. The focused
         window, or the viewer, is shown at normal size. Every window has a compact card,
         the focused one's too, so the cards keep their places. -->
    <main class="main-content">
      <div
        class="workspace"
        :class="{ 'has-focus': windowFocused }"
        :style="workspaceStyle"
        aria-label="Windows"
      >
        <template v-for="item in windows" :key="item.id">
          <template v-for="view in viewsOf(item)" :key="`${item.id}-${view}`">
            <SearchWindow
              v-if="item.search"
              :class="view === 'normal' ? 'focused' : 'docked'"
              :search="item.search.search"
              :label="item.search.label"
              :compact="view === 'card'"
              :active="view === 'card' && item.id === focusedWindowId"
              :viewing="viewingWindows.includes(item.id)"
              :can-choose-index="!isPublicMode"
              :no-api="apiConnection.error"
              @expand="focusWindow(item.id)"
              @minimize="focusViewer"
              @close="closeSearch(item.id)"
              @duplicate="workspace.duplicateSearch(item.id)"
              @update:label="item.search.label = $event"
              @select-hits="(hits, options) => handleSearchSelected(item.search, hits, options)"
              @open-index="indexDialogOpen = true"
            />
            <ExternalDataWindow
              v-else
              v-model:level="externalLevel"
              :class="view === 'normal' ? 'focused' : 'docked'"
              :records="externalRecords.records.value"
              :regions="externalRecords.regions.value"
              :protoclusters="externalRecords.protoclusters.value"
              :selected-keys="selectedExternalKeys"
              :loading="externalRecords.loading.value"
              :error="externalRecords.error.value"
              :compact="view === 'card'"
              :active="view === 'card' && item.id === focusedWindowId"
              :viewing="viewingWindows.includes(item.id)"
              @expand="focusWindow(item.id)"
              @minimize="focusViewer"
              @load="loadDialogOpen = true"
              @select="handleExternalSelected"
              @select-parts="handleExternalPartsSelected"
            />
          </template>
        </template>
        <button type="button" class="new-search docked" title="Open a new search window" @click="workspace.addSearch()">
          <span aria-hidden="true">+</span> New search
        </button>
      </div>

      <!-- The viewers: the compared items, and one record, each a window of its own. The
           enlarged one takes the room the windows leave; the other one is a strip below it.
           While a window is enlarged, both are compact strips. Beside a record, the compact
           compared items only show the record's item, to leave the record the room. -->
      <div class="viewers" :class="{ compact: windowFocused }">
        <section
          v-if="hasMulti"
          class="viewer-window multi-window"
          :class="{ compact: enlarged !== 'multi', mini: multiMini }"
          aria-label="Compared items"
        >
          <header class="viewer-header" @click="enlarged !== 'multi' && focusViewer(MULTI_VIEWER)">
            <h2>Compared</h2>
            <span class="viewer-subject">
              <strong>{{ multiCountText }}</strong>
              <span class="viewer-file"> · from {{ multiRecordCount }} {{ multiRecordCount === 1 ? 'record' : 'records' }}</span>
            </span>
            <button
              v-if="enlarged !== 'multi'"
              type="button"
              class="viewer-toggle"
              title="Enlarge the compared items"
              aria-label="Enlarge the compared items"
              @click.stop="focusViewer(MULTI_VIEWER)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" /></svg>
            </button>
            <button
              v-else-if="windows.length"
              type="button"
              class="viewer-toggle"
              title="Make the compared items compact"
              aria-label="Make the compared items compact"
              @click.stop="focusWindow(lastWindowId)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3v3H3M10 3v3h3M6 13v-3H3M10 13v-3h3" /></svg>
            </button>
          </header>
          <!-- The scrollbar always shows, so the viewer's width does not change with the
               number of tracks, which would redraw it -->
          <div class="viewer-body multi-body">
            <MultiRegionViewer
              :items="multiItems"
              :item-kind="multiKind"
              :inspected-key="inspectedKey"
              :placements="trackPlacements"
              :solo-key="multiMini ? inspectedKey : null"
              @update:placements="trackPlacements = $event"
              @inspect="inspectItem"
              @error="handleViewerError"
            >
              <template #actions>
                <button
                  v-if="clinkerEnabled"
                  type="button"
                  class="clinker-button"
                  :disabled="!canClinker"
                  :title="clinkerTitle"
                  @click="clinkerOpen = true"
                >
                  Compare in clinker
                </button>
              </template>
            </MultiRegionViewer>
          </div>
        </section>

        <!-- One record: a single selection, or the compared item whose label was clicked -->
        <section
          v-if="hasRecord"
          class="viewer-window record-window"
          :class="{ compact: enlarged !== 'record' }"
          aria-label="Record"
        >
          <header class="viewer-header" @click="enlarged !== 'record' && focusViewer(RECORD_VIEWER)">
            <h2>Record</h2>
            <span class="viewer-subject">
              <strong>{{ currentRecordData.recordId }}</strong>
              <span v-if="viewedRegionLabel"> · {{ viewedRegionLabel }}</span>
              <span class="viewer-file"> · {{ currentRecordData.filename }}</span>
            </span>
            <button
              v-if="enlarged !== 'record'"
              type="button"
              class="viewer-toggle"
              title="Enlarge the record"
              aria-label="Enlarge the record"
              @click.stop="focusViewer(RECORD_VIEWER)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" /></svg>
            </button>
            <button
              v-else-if="windows.length"
              type="button"
              class="viewer-toggle"
              title="Make the record compact"
              aria-label="Make the record compact"
              @click.stop="focusWindow(lastWindowId)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3v3H3M10 3v3h3M6 13v-3H3M10 13v-3h3" /></svg>
            </button>
            <!-- Beside compared items, the record is one they lead to, and can be closed -->
            <button
              v-if="hasMulti"
              type="button"
              class="viewer-toggle viewer-close"
              title="Close this record"
              aria-label="Close this record"
              @click.stop="clearRecord"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </header>
          <div class="viewer-body record-body">
            <RegionViewerContainer
              :key="viewerKey"
              :data-provider="viewerProvider"
              :record-id="currentRecordId"
              :record-data="currentRecordData"
              :initial-region-id="initialRegionId"
              :initial-protocluster-number="initialProtoclusterNumber"
              :show-record-info="enlarged === 'record' && !hasMulti"
              @region-changed="handleRegionChanged"
              @annotation-clicked="handleAnnotationClicked"
              @error="handleViewerError"
            />
          </div>
        </section>

        <section
          v-if="!hasView"
          class="viewer-window empty"
          :class="{ compact: windowFocused }"
          aria-label="Viewer"
        >
          <header class="viewer-header">
            <h2>Viewer</h2>
            <span class="viewer-subject muted">Select a search result or an external record to view it here</span>
          </header>
          <p v-if="!windowFocused" class="placeholder">
            Pick a result in one of the windows above to view it here, or tick several regions
            or protoclusters, in any of the windows, to compare their genes.
          </p>
        </section>
      </div>
    </main>

    <AppDialog
      v-if="!isPublicMode"
      :open="indexDialogOpen"
      title="Index"
      @close="indexDialogOpen = false"
    >
      <!-- Index selection stays mounted, as it reopens the last used index on startup -->
      <IndexSelection
        v-show="!folderForIndexing"
        :index-path="selectedIndexPath"
        @index-changed="handleIndexChanged"
        @create-index-for-folder="handleCreateIndexForFolder"
      />
      <IndexCreation
        v-if="folderForIndexing"
        :folder-path="folderForIndexing"
        :index-path="indexPathForCreation"
        :available-files="availableFiles"
        :is-loading-files="isLoadingFiles"
        :needs-preprocessing="needsPreprocessing"
        @preprocessing-completed="handlePreprocessingCompleted"
        @folder-changed="handleFolderForIndexingChanged"
        @cancel="handleCancelIndexCreation"
      />
    </AppDialog>

    <ApiDialog
      v-if="apiConnection.allowCustom"
      :open="apiDialogOpen"
      @close="apiDialogOpen = false"
    />

    <LoadDataDialog
      :open="loadDialogOpen"
      :initial-accessions="urlAccessions"
      @loaded="handleLoaded"
      @close="loadDialogOpen = false"
    />

    <ClinkerDialog
      v-if="clinkerEnabled"
      :open="clinkerOpen"
      :items="multiItems"
      :item-kind="multiKind"
      @close="clinkerOpen = false"
    />
  </div>
</template>

<script>
import { computed, markRaw, onMounted, ref, watch } from 'vue'
import AppDialog from './components/AppDialog.vue'
import ApiDialog from './components/ApiDialog.vue'
import ClinkerDialog from './components/ClinkerDialog.vue'
import IndexCreation from './components/IndexCreation.vue'
import IndexSelection from './components/IndexSelection.vue'
import LoadDataDialog from './components/LoadDataDialog.vue'
import ExternalDataWindow from './components/ExternalDataWindow.vue'
import MultiRegionViewer from './components/MultiRegionViewer.vue'
import RegionViewerContainer from './components/RegionViewerContainer.vue'
import SearchWindow from './components/SearchWindow.vue'
import { FRONTEND_VERSION, api, apiConnection, apiSettled, apiStorage, browserStorage } from './services/api'
import { EXTERNAL_SOURCES } from './services/externalSources'
import { MAX_CLINKER_ITEMS } from './services/clinker'
import { BGCViewerAPIProvider } from '@/services/dataProviders'
import {
  canMultiSelect,
  multiViewItemFromHit,
  protoclusterNumberFromHit,
  recordSelectionFromHit,
  regionIdFromHit
} from '@/services/searchNavigation'
import {
  EXTERNAL_SELECTION_STORAGE_KEY,
  multiViewItemFromExternalPart,
  parseSavedExternalSelection,
  protoclusterNumberOf,
  useExternalRecords
} from '@/composables/useExternalRecords'
import { EXTERNAL_WINDOW, MULTI_VIEWER, RECORD_VIEWER, VIEWER, enlargedViewer, useWorkspace } from '@/composables/useWorkspace'

// The viewer is remounted per provider, so a record never loads through the previous one.
const providerKeys = new WeakMap()
let providerCounter = 0
const providerKey = (provider) => {
  if (!providerKeys.has(provider)) providerKeys.set(provider, `provider-${++providerCounter}`)
  return providerKeys.get(provider)
}

export default {
  name: 'App',
  components: {
    AppDialog,
    ApiDialog,
    ClinkerDialog,
    IndexCreation,
    IndexSelection,
    LoadDataDialog,
    ExternalDataWindow,
    MultiRegionViewer,
    RegionViewerContainer,
    SearchWindow
  },
  setup() {
    // The API in use, and the dialog to choose another one
    const apiDialogOpen = ref(false)
    const apiName = computed(() => {
      if (apiConnection.state === 'unavailable') return 'none'
      return apiConnection.custom ? apiConnection.url.replace(/^https?:\/\//, '') || 'this server' : 'default'
    })
    // Until the API tells its mode, and without one, its file system is not offered
    const isPublicMode = computed(() => apiConnection.publicMode)

    // Accessions in the URL (e.g. ?antismash_db=GCF_000725555.1 or ?mibig=BGC0002204.3)
    // are added to the external data on startup, and selected. They are taken out of the
    // URL, as the entries stay without them, and the URL does not follow what is loaded.
    const pageUrl = new URL(window.location.href)
    const urlAccessions = Object.fromEntries(
      Object.entries(EXTERNAL_SOURCES)
        .map(([id, source]) => [id, pageUrl.searchParams.getAll(source.urlParam).map(value => value.trim()).filter(Boolean)])
        .filter(([, accessions]) => accessions.length)
    )
    if (Object.values(EXTERNAL_SOURCES).some(source => pageUrl.searchParams.has(source.urlParam))) {
      Object.values(EXTERNAL_SOURCES).forEach(source => pageUrl.searchParams.delete(source.urlParam))
      window.history.replaceState(window.history.state, '', pageUrl)
    }

    // Index selection and creation, in the index dialog
    const indexDialogOpen = ref(false)
    const selectedIndexPath = ref('')
    const folderForIndexing = ref('')
    const indexPathForCreation = ref('')
    const availableFiles = ref([])
    const isLoadingFiles = ref(false)
    const needsPreprocessing = ref(false)
    const indexName = computed(() => selectedIndexPath.value.split(/[\\/]/).pop() || '')

    // The backend index is searched in any number of search windows; external files
    // and accessions are listed beside them in a window of their own
    const apiProvider = markRaw(new BGCViewerAPIProvider({ client: api }))
    // The search windows are kept in the browser, per API, so a reload brings them
    // back. Without storage, they last as long as the page.
    const storage = browserStorage()
    // A new query or level drops a window's selected hits, which the viewer then stops showing
    const workspace = useWorkspace(() => apiProvider, { storage: apiStorage(), onSelectionCleared: () => applySelection() })
    const externalRecords = useExternalRecords()
    const loadDialogOpen = ref(false)
    // The keys of the selected external record, or of its selected regions or protoclusters
    const selectedExternalKeys = ref([])
    const externalLevel = ref('region')
    // The regions and protoclusters of the external records, which can be compared
    const externalParts = computed(() => [...externalRecords.regions.value, ...externalRecords.protoclusters.value])

    // The selection among the external records is kept like their files, which come back
    // with the page from browser storage, a source at a time. What was selected is selected
    // again as its source comes back, until something else is selected.
    let pendingExternalSelection = null
    try {
      pendingExternalSelection = parseSavedExternalSelection(JSON.parse(storage?.getItem(EXTERNAL_SELECTION_STORAGE_KEY) ?? 'null'))
    } catch (error) {
      console.warn('Failed to restore the selection of the external records:', error)
    }
    if (pendingExternalSelection) externalLevel.value = pendingExternalSelection.level
    const saveExternalSelection = () => {
      if (!storage) return
      try {
        storage.setItem(EXTERNAL_SELECTION_STORAGE_KEY, JSON.stringify({
          level: externalLevel.value,
          keys: pendingExternalSelection?.keys ?? selectedExternalKeys.value
        }))
      } catch (error) {
        console.warn('Failed to save the selection of the external records:', error)
      }
    }
    // Until every source is back, the saved selection is still to be restored
    watch([selectedExternalKeys, externalLevel], saveExternalSelection)
    const dropPendingExternalSelection = () => {
      if (!pendingExternalSelection) return
      pendingExternalSelection = null
      saveExternalSelection()
    }

    // The windows in screen order: the searches, then the external data
    // The external data window is always there, as it is where data is loaded from
    const windows = computed(() => [
      ...workspace.searches.value.map(search => ({ id: search.id, search })),
      { id: EXTERNAL_WINDOW, search: null }
    ])

    // One window, or one of the viewers, is shown at normal size
    const focusedWindowId = computed(() =>
      windows.value.some(window => window.id === workspace.focus.value) ? workspace.focus.value : null
    )
    const windowFocused = computed(() => focusedWindowId.value !== null)
    // The window that was last at normal size, which the viewer gives way to again
    const lastWindowId = ref(null)
    watch(focusedWindowId, id => { if (id) lastWindowId.value = id }, { immediate: true })

    const focusWindow = (id) => {
      workspace.focus.value = windows.value.some(window => window.id === id) ? id : windows.value[0]?.id ?? VIEWER
    }
    // The viewer that was last enlarged, which a window gives way to again
    const lastViewer = ref(VIEWER)
    watch(() => workspace.focus.value, focus => {
      if (focus === MULTI_VIEWER || focus === RECORD_VIEWER) lastViewer.value = focus
    }, { immediate: true })
    // Enlarges a viewer: the one asked, or the one last enlarged
    const focusViewer = (viewer) => {
      workspace.focus.value = viewer === MULTI_VIEWER || viewer === RECORD_VIEWER ? viewer : lastViewer.value
    }
    // How a window is shown: as a card, and the focused one also at normal size
    const viewsOf = (item) => (item.id === focusedWindowId.value ? ['normal', 'card'] : ['card'])

    // The focused window fills the first column; the cards stack beside it, each
    // row as tall as its card, and the last row takes what is left
    const workspaceStyle = computed(() => {
      if (!windowFocused.value) return {}
      // A card for every window, and the new search button
      return { gridTemplateRows: `repeat(${windows.value.length + 1}, auto) minmax(0, 1fr)` }
    })

    // The windows whose results the viewer shows, marked in their compact cards
    const viewingWindows = ref([])

    // The viewed record and the provider it comes from
    const viewerProvider = ref(null)
    const viewerKey = ref('')
    const currentRecordId = ref('')
    const currentRecordData = ref(null)
    const initialRegionId = ref('')
    // Set for a protocluster search hit, whose protocluster the viewer zooms to instead of the region
    const initialProtoclusterNumber = ref(null)
    // The region the viewer is zoomed to, for its header
    const viewedRegionId = ref('')
    const hasRecord = computed(() => Boolean(viewerProvider.value && currentRecordId.value))
    // Several selected regions or protoclusters, of any windows, are compared instead of one
    // record being shown; each item brings the provider of its source
    const multiItems = ref([])
    // The key of the compared item shown in the record viewer, if any
    const inspectedKey = ref(null)
    const hasMulti = computed(() => multiItems.value.length > 0)
    const hasView = computed(() => hasRecord.value || hasMulti.value)
    // The enlarged viewer, when no window is
    const enlarged = computed(() => windowFocused.value
      ? null
      : enlargedViewer(workspace.focus.value, { multi: hasMulti.value, record: hasRecord.value }))
    // The compared items, compact beside the record of one of them, only show that one
    const multiMini = computed(() =>
      hasMulti.value && hasRecord.value && enlarged.value !== 'multi'
      && multiItems.value.some(item => item.key === inspectedKey.value))
    const multiRecordCount = computed(() =>
      new Set(multiItems.value.map(item => `${providerKey(item.provider)}:${item.entryId}`)).size)
    const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`
    // What the compared items are: regions, protoclusters, or both
    const multiKind = computed(() => {
      const protoclusters = multiItems.value.filter(item => item.protoclusterNumber != null).length
      if (protoclusters === 0) return 'region'
      return protoclusters === multiItems.value.length ? 'protocluster' : 'item'
    })
    const multiCountText = computed(() => {
      const protoclusters = multiItems.value.filter(item => item.protoclusterNumber != null).length
      const regions = multiItems.value.length - protoclusters
      return [regions && plural(regions, 'region'), protoclusters && plural(protoclusters, 'protocluster')]
        .filter(Boolean).join(' and ')
    })
    // The compared items in clinker, in a dialog that keeps its comparison while they stay.
    // Only where the backend has clinker installed and switched on, as its status says.
    const clinkerEnabled = computed(() => apiConnection.clinkerEnabled)
    const clinkerOpen = ref(false)
    const canClinker = computed(() =>
      multiItems.value.length >= 2 && multiItems.value.length <= MAX_CLINKER_ITEMS)
    const clinkerTitle = computed(() => canClinker.value
      ? 'Align the genes of the compared items with clinker, and show them linked'
      : `clinker compares ${MAX_CLINKER_ITEMS} items at most`)
    const viewedRegionLabel = computed(() => {
      const region = viewedRegionId.value.replace(/^region_/, 'region ')
      if (region && initialProtoclusterNumber.value != null && viewedRegionId.value === initialRegionId.value) {
        return `${region}, protocluster ${initialProtoclusterNumber.value}`
      }
      return region
    })

    // The record viewer's record, cleared without touching the compared items
    const clearRecord = () => {
      currentRecordId.value = ''
      currentRecordData.value = null
      initialRegionId.value = ''
      initialProtoclusterNumber.value = null
      viewedRegionId.value = ''
      inspectedKey.value = null
    }

    const clearViewer = () => {
      viewerProvider.value = null
      viewerKey.value = ''
      clearRecord()
      multiItems.value = []
    }

    // Shows a record in the record viewer, leaving the compared items as they are
    const setRecord = (provider, recordData, regionId = '', protoclusterNumber = null) => {
      viewerProvider.value = provider
      viewerKey.value = providerKey(provider)
      currentRecordData.value = {
        entryId: recordData.entryId,
        recordId: recordData.recordId,
        filename: recordData.filename
      }
      // Use entryId (which includes the filename) for uniqueness, not recordId
      currentRecordId.value = recordData.entryId
      initialRegionId.value = regionId
      initialProtoclusterNumber.value = protoclusterNumber
      viewedRegionId.value = regionId
    }

    // Shows one record alone: the multi viewer closes
    const showRecord = (provider, recordData, regionId = '', protoclusterNumber = null) => {
      multiItems.value = []
      inspectedKey.value = null
      setRecord(provider, recordData, regionId, protoclusterNumber)
    }

    // Compares several items in the multi viewer. The record viewer only stays open
    // for an item inspected from it that is still compared.
    const showItems = (items) => {
      multiItems.value = items
      if (!items.some(item => item.key === inspectedKey.value)) clearRecord()
    }

    // A compared item whose label was clicked, shown in its record, enlarged below the
    // compared items, which stay in view as a strip to inspect others from
    const inspectItem = (item) => {
      setRecord(item.provider, item, item.regionId, item.protoclusterNumber)
      inspectedKey.value = item.key
      focusViewer(RECORD_VIEWER)
    }

    // The selection is what is selected in all windows together. A plain click selects one
    // thing everywhere; added to with the checkboxes, Ctrl/Cmd-click or Shift-click, the
    // regions and protoclusters of several windows are selected together and compared.
    // Records cannot be compared, so they are only selected alone.
    const selectedEntries = () => {
      const entries = []
      // The hits kept from an earlier visit cannot be shown without their API
      const searches = apiConnection.state === 'unavailable' ? [] : workspace.searches.value
      searches.forEach(({ id, search }) => {
        const level = search.state.searchedLevel
        search.state.selectedHits.forEach(hit => entries.push({ windowId: id, level, hit }))
      })
      const partsByKey = new Map(externalParts.value.map(part => [part.key, part]))
      const recordsByKey = new Map(externalRecords.records.value.map(record => [record.key, record]))
      selectedExternalKeys.value.forEach(key => {
        if (partsByKey.has(key)) entries.push({ windowId: EXTERNAL_WINDOW, externalPart: partsByKey.get(key) })
        else if (recordsByKey.has(key)) entries.push({ windowId: EXTERNAL_WINDOW, externalRecord: recordsByKey.get(key) })
      })
      return entries
    }

    const itemOf = (entry) => {
      if (entry.hit) {
        const item = multiViewItemFromHit(entry.level, entry.hit)
        return item && { ...item, provider: apiProvider }
      }
      return entry.externalPart ? multiViewItemFromExternalPart(entry.externalPart) : null
    }

    const showEntry = (entry) => {
      if (entry.hit) {
        const { level, hit } = entry
        showRecord(apiProvider, recordSelectionFromHit(level, hit), regionIdFromHit(level, hit), protoclusterNumberFromHit(level, hit))
      } else if (entry.externalPart) {
        const { record, regionId } = entry.externalPart
        showRecord(record.provider, record, regionId, protoclusterNumberOf(entry.externalPart))
      } else {
        showRecord(entry.externalRecord.provider, entry.externalRecord)
      }
    }

    // Show the selection: one thing in the record viewer, several compared
    const applySelection = () => {
      const entries = selectedEntries()
      viewingWindows.value = [...new Set(entries.map(entry => entry.windowId))]
      if (entries.length === 0) {
        clearViewer()
        forgetTrackPlacements()
        return
      }
      // The same region selected in two windows is compared once
      const items = [...new Map(entries.map(itemOf).filter(Boolean).map(item => [item.key, item])).values()]
      if (entries.length === 1 || items.length < 2) showEntry(entries[0])
      else showItems(items)
      forgetTrackPlacements()
    }

    // How the compared items' tracks were shifted and reversed is kept with the selection:
    // items no longer compared are placed as they come again. Those of the saved external
    // selection are kept until it is back or let go.
    const forgetTrackPlacements = () => {
      // Those of an API's items are kept until it is back
      if (apiConnection.state === 'unavailable') return
      const kept = new Set([
        ...multiItems.value.map(item => item.key),
        ...(pendingExternalSelection?.keys ?? [])
      ])
      const placements = workspace.trackPlacements.value
      if (Object.keys(placements).every(key => kept.has(key))) return
      workspace.trackPlacements.value = Object.fromEntries(Object.entries(placements).filter(([key]) => kept.has(key)))
    }

    // Change one window's selection. A selection that replaces the others, or one that
    // cannot be compared, clears the other windows' selections; added to, it only clears
    // those that cannot be compared.
    const changeSelection = (windowId, { exclusive, comparable }, setOwn) => {
      // Selected before the uploads are back, the saved selection among them is let go
      dropPendingExternalSelection()
      const keepOthers = !exclusive && comparable
      workspace.searches.value.forEach(({ id, search }) => {
        if (id === windowId) return
        if (!keepOthers || !canMultiSelect(search.state.searchedLevel)) search.state.selectedHits = []
      })
      if (windowId !== EXTERNAL_WINDOW) {
        const partKeys = new Set(externalParts.value.map(part => part.key))
        const recordSelected = selectedExternalKeys.value.some(key => !partKeys.has(key))
        if (!keepOthers || recordSelected) selectedExternalKeys.value = []
      }
      setOwn()
      applySelection()
    }

    const handleSearchSelected = (searchWindow, hits, { exclusive } = { exclusive: true }) => {
      const { state } = searchWindow.search
      const comparable = canMultiSelect(state.searchedLevel)
      changeSelection(searchWindow.id, { exclusive, comparable }, () => { state.selectedHits = hits })
    }

    const handleExternalSelected = (record) => {
      changeSelection(EXTERNAL_WINDOW, { exclusive: true, comparable: false }, () => {
        selectedExternalKeys.value = [record.key]
      })
    }

    const handleExternalPartsSelected = (parts, { exclusive } = { exclusive: true }) => {
      changeSelection(EXTERNAL_WINDOW, { exclusive, comparable: true }, () => {
        selectedExternalKeys.value = parts.map(part => part.key)
      })
    }

    const closeSearch = (id) => {
      const closed = workspace.searches.value.find(search => search.id === id)
      const hadSelection = Boolean(closed?.search.state.selectedHits.length)
      workspace.removeSearch(id)
      if (hadSelection) applySelection()
    }

    // External records that are gone, or loaded anew, are no longer selected or shown
    const dropViewerIfUnloaded = () => {
      const records = externalRecords.records.value
      const keys = new Set([...records.map(record => record.key), ...externalParts.value.map(part => part.key)])
      const providers = new Set([apiProvider, ...records.map(record => record.provider)])
      const kept = selectedExternalKeys.value.filter(key => keys.has(key))
      const stale = kept.length !== selectedExternalKeys.value.length
        || (viewerProvider.value && !providers.has(viewerProvider.value))
        || multiItems.value.some(item => !providers.has(item.provider))
      selectedExternalKeys.value = kept
      if (stale) applySelection()
    }

    // All files of a source, as one was added or removed, or as they came back from browser
    // storage on startup. An entry added from a database or the URL comes with the name of
    // its file to select, and is shown right away.
    const handleLoaded = async (source, files, { select } = {}) => {
      // Those that come back on startup arrive with the dialog closed; they should not
      // take the place of the search results
      const asked = loadDialogOpen.value
      const records = await externalRecords.setFiles(source, files)
      dropViewerIfUnloaded()
      if (select) {
        const record = records.find(record => record.filename === select)
        if (record) {
          handleExternalSelected(record)
          focusViewer()
        }
        return
      }
      restoreExternalSelection()
      if (asked && records.length > 0) workspace.focus.value = EXTERNAL_WINDOW
    }

    // Select again what was selected among the external records when the page was left,
    // of the sources that are back. It was saved together with the searches' selections,
    // so it goes with those it finds.
    const restoreExternalSelection = () => {
      if (!pendingExternalSelection) return
      const loaded = new Set([
        ...externalRecords.records.value.map(record => record.key),
        ...externalParts.value.map(part => part.key)
      ])
      const kept = pendingExternalSelection.keys.filter(key => loaded.has(key))
      if (kept.length === 0 || kept.join('\n') === selectedExternalKeys.value.join('\n')) return
      selectedExternalKeys.value = kept
      applySelection()
    }

    const openIndex = async (indexPath) => {
      if (indexPath) {
        try {
          await api.post('/api/select-database', { path: indexPath })
        } catch (err) {
          console.warn('Failed to set database path:', err.response?.data?.error || err.message)
        }
      }
      // The searches keep their selections on the index they were made on, as after a
      // reload, and drop them on another; which is settled as soon as the index opens,
      // so the viewer shows the kept selection, or no longer shows the dropped one
      const opening = workspace.openIndex(indexPath || '')
      applySelection()
      await opening
    }

    const handleIndexChanged = async (indexPath) => {
      selectedIndexPath.value = indexPath
      indexDialogOpen.value = false
      await openIndex(indexPath)
    }

    const resetIndexCreation = () => {
      folderForIndexing.value = ''
      indexPathForCreation.value = ''
      availableFiles.value = []
      isLoadingFiles.value = false
      needsPreprocessing.value = false
    }

    const handleCreateIndexForFolder = ({ folderPath, indexPath, files }) => {
      folderForIndexing.value = folderPath
      indexPathForCreation.value = indexPath || ''
      availableFiles.value = files.availableFiles || []
      isLoadingFiles.value = files.isLoadingFiles || false
      needsPreprocessing.value = files.needsPreprocessing || false
    }

    const handleFolderForIndexingChanged = (newFolderPath) => {
      folderForIndexing.value = newFolderPath
    }

    const handlePreprocessingCompleted = async (indexPath) => {
      resetIndexCreation()
      await handleIndexChanged(indexPath)
    }

    const handleCancelIndexCreation = () => {
      resetIndexCreation()
    }

    const handleRegionChanged = (regionId) => {
      viewedRegionId.value = regionId || ''
    }

    // The details of a clicked annotation need the room of the enlarged record viewer
    const handleAnnotationClicked = () => {
      focusViewer(RECORD_VIEWER)
    }

    const handleViewerError = (error) => {
      console.error('Viewer error:', error)
    }

    // Before an index opens, its search window says how to open one
    if (workspace.searches.value.length === 0) workspace.addSearch()

    onMounted(async () => {
      await apiSettled()
      if (apiConnection.state === 'unavailable') {
        console.warn('No API:', apiConnection.error)
        // Standing alone, the viewer shows files loaded in the browser. An API that the
        // user chose is missed instead, and its search windows tell why.
        if (!apiConnection.custom && windowFocused.value) focusWindow(EXTERNAL_WINDOW)
        // Without its hits, which may be shown beside restored external records
        if (hasView.value) applySelection()
        return
      }
      // Public mode serves one fixed index; in local mode the index dialog opens
      // the last used index and reports it through handleIndexChanged
      if (isPublicMode.value) await openIndex('')
    })

    return {
      FRONTEND_VERSION,
      apiConnection,
      apiName,
      apiDialogOpen,
      isPublicMode,
      urlAccessions,
      indexDialogOpen,
      selectedIndexPath,
      indexName,
      folderForIndexing,
      indexPathForCreation,
      availableFiles,
      isLoadingFiles,
      needsPreprocessing,
      workspace,
      trackPlacements: workspace.trackPlacements,
      windows,
      focusedWindowId,
      windowFocused,
      enlarged,
      multiMini,
      MULTI_VIEWER,
      RECORD_VIEWER,
      lastWindowId,
      workspaceStyle,
      viewingWindows,
      focusWindow,
      focusViewer,
      viewsOf,
      closeSearch,
      externalRecords,
      loadDialogOpen,
      selectedExternalKeys,
      externalLevel,
      hasRecord,
      hasMulti,
      hasView,
      multiItems,
      multiKind,
      multiCountText,
      multiRecordCount,
      clinkerEnabled,
      clinkerOpen,
      canClinker,
      clinkerTitle,
      inspectedKey,
      inspectItem,
      clearRecord,
      viewedRegionLabel,
      viewerProvider,
      viewerKey,
      currentRecordId,
      currentRecordData,
      initialRegionId,
      initialProtoclusterNumber,
      handleSearchSelected,
      handleExternalSelected,
      handleExternalPartsSelected,
      handleLoaded,
      handleIndexChanged,
      handleCreateIndexForFolder,
      handleFolderForIndexingChanged,
      handlePreprocessingCompleted,
      handleCancelIndexCreation,
      handleRegionChanged,
      handleAnnotationClicked,
      handleViewerError
    }
  }
}
</script>

<style>
/* Global font styling */
* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body,
html,
#app {
  font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
  line-height: 1.6;
  color: #333;
  background-color: #f4f4f4;
  height: 100%;
  overflow: hidden;
}

/* App container - fills viewport */
.app-container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

/* Header spanning full width */
.app-header {
  background: white;
  border-bottom: 2px solid #e0e0e0;
  padding: 12px 20px;
  box-shadow: 0 2px 4px rgba(0,0,0,0.08);
  display: flex;
  align-items: center;
  gap: 20px;
  flex-shrink: 0;
  z-index: 10;
}

.app-header h1 {
  color: #2c3e50;
  margin: 0;
  font-size: 24px;
}

.header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.header-button {
  display: inline-flex;
  max-width: 320px;
  height: 34px;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid #aebbc4;
  border-radius: 4px;
  background: #fff;
  color: #30434f;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.header-button:hover {
  background: #edf2f5;
}

.header-button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.header-button-detail {
  overflow: hidden;
  color: #687681;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16px;
  min-width: 0;
  margin-left: auto;
}

.app-header .version-info {
  color: #666;
  font-size: 0.85rem;
  font-weight: 500;
  white-space: nowrap;
}

@media (max-width: 900px) {
  .app-header {
    flex-wrap: wrap;
    gap: 10px;
  }

  .header-tools {
    width: 100%;
    justify-content: flex-start;
    margin-left: 0;
  }
}

.header-links {
  color: #777;
  display: flex;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.header-links a {
  color: #1976d2;
  text-decoration: none;
  font-size: 0.9rem;
  font-weight: 500;
  transition: color 0.2s;
}

.header-links a:hover {
  color: #1565c0;
  text-decoration: underline;
}

/* Main content: the windows over the viewer, sized to fit the screen without scrolling */
.main-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 12px 20px 16px;
  overflow-y: auto;
  background-color: #f4f4f4;
}

/* Viewer focused: every window is a compact card in one row */
.workspace {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 10px;
}

.workspace > .docked {
  width: 230px;
}

/* A window focused: it fills the first column, the compact cards stack beside it */
.workspace.has-focus {
  display: grid;
  flex: 1 1 0;
  grid-template-columns: minmax(0, 1fr) 230px;
  align-content: stretch;
  min-height: 360px;
}

.workspace.has-focus > .focused {
  grid-column: 1;
  grid-row: 1 / -1;
}

.workspace.has-focus > .docked {
  grid-column: 2;
  width: auto;
}

.new-search {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  align-self: stretch;
  padding: 6px 10px;
  border: 1px dashed #aebbc4;
  border-radius: 8px;
  background: transparent;
  color: #40525e;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.workspace.has-focus > .new-search {
  align-self: start;
}

.new-search:hover {
  border-color: #1976b5;
  background: #fff;
  color: #145f92;
}

.new-search:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

/* The viewers, below the windows. The enlarged one takes the room the windows leave, the
   other one is a strip below it. While a window is enlarged, both are strips below it. */
.viewers {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}

.viewers.compact {
  flex: 0 0 auto;
}

.viewer-window {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 420px;
  border: 1px solid #dce3e8;
  border-radius: 8px;
  background: #f8f9fa;
  overflow: hidden;
}

/* Beside the enlarged viewer, a strip as tall as its content, up to a height that leaves
   the enlarged one the room for its details */
.viewer-window.compact {
  flex: 0 1 auto;
  min-height: 0;
  max-height: clamp(200px, 30vh, 380px);
}

.viewer-window.compact > .viewer-body {
  flex-basis: auto;
}

/* Below an enlarged window, as tall as the viewer strip was */
.viewers.compact > .viewer-window.compact:not(.mini) {
  flex: 0 0 clamp(240px, 38vh, 460px);
  max-height: none;
}

.viewers.compact > .viewer-window.compact:not(.mini) > .viewer-body {
  flex-basis: 0;
}

/* Below the compared items' track, the record is lower, to leave the window its room */
.viewers.compact > .mini ~ .viewer-window.compact {
  flex-basis: clamp(200px, 30vh, 380px);
}

/* The compared items beside the record of one of them: its track alone, as tall as it is */
.viewer-window.mini {
  flex: 0 0 auto;
  max-height: none;
}

.viewer-window.mini > .viewer-body {
  padding-top: 6px;
  padding-bottom: 6px;
  overflow-y: hidden;
}

.viewer-window.compact.empty,
.viewers.compact > .viewer-window.compact.empty {
  flex-basis: auto;
}

.viewer-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  min-height: 41px;
  padding: 6px 8px 6px 12px;
  border-bottom: 1px solid #dce3e8;
  background: #fff;
}

.viewer-window.empty .viewer-header {
  border-bottom: 0;
}

/* A compact viewer is enlarged by a click on its header */
.viewer-window.compact:not(.empty) .viewer-header {
  cursor: pointer;
}

.viewer-window.compact:not(.empty) .viewer-header:hover {
  background: #f3f7fa;
}

.viewer-header h2 {
  margin: 0;
  color: #263442;
  font-size: 15px;
}

.viewer-subject {
  min-width: 0;
  overflow: hidden;
  color: #30434f;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.viewer-subject.muted,
.viewer-file {
  color: #687681;
}

.viewer-subject.muted {
  font-style: italic;
}

.viewer-toggle {
  display: inline-flex;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: #52616d;
  cursor: pointer;
}

.viewer-toggle svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
}

.viewer-toggle:hover {
  border-color: #dce3e8;
  background: #edf2f5;
}

.viewer-toggle:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.viewer-close {
  margin-left: 0;
}

/* A viewer's content takes what its header leaves, and scrolls */
.viewer-body {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  padding: 12px 15px;
  overflow-y: auto;
}

/* The scrollbar always shows, so the multi viewer's width does not change with the
   number of tracks, which would redraw it */
.multi-body {
  overflow-y: scroll;
}

/* The record viewer grows with the details below its tracks; its body scrolls */
.record-body > .region-viewer-container {
  flex: 1 1 0;
  height: auto;
  min-height: 0;
}

.clinker-button {
  flex-shrink: 0;
  padding: 2px 8px;
  border: 1px solid #b9c5cc;
  border-radius: 4px;
  background: #fff;
  color: #263442;
  cursor: pointer;
  font-size: 12px;
}

.clinker-button:hover:not(:disabled) {
  background: #edf2f5;
}

.clinker-button:disabled {
  color: #9aa7b0;
  cursor: default;
}

.clinker-button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.placeholder {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: #666;
  font-style: italic;
}

@media (max-width: 800px) {
  .workspace.has-focus {
    grid-template-columns: minmax(0, 1fr);
  }

  .workspace.has-focus > .focused,
  .workspace.has-focus > .docked {
    grid-column: 1;
    grid-row: auto;
  }
}

.main-content::-webkit-scrollbar,
.viewer-body::-webkit-scrollbar {
  width: 10px;
}

.main-content::-webkit-scrollbar-track,
.viewer-body::-webkit-scrollbar-track {
  background: #f1f1f1;
}

.main-content::-webkit-scrollbar-thumb,
.viewer-body::-webkit-scrollbar-thumb {
  background: #888;
  border-radius: 5px;
}

.main-content::-webkit-scrollbar-thumb:hover,
.viewer-body::-webkit-scrollbar-thumb:hover {
  background: #555;
}
</style>
