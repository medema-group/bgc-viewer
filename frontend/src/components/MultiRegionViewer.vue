<template>
  <div class="multi-region-viewer">
    <div v-if="!soloItem" class="multi-bar">
      <p class="multi-summary">
        {{ withDomains ? 'Genes and Pfam domains' : 'Genes' }} of {{ items.length }} {{ unit }}, each from its start;
        click a label to show it in its record, drag it to reorder; Ctrl/⌘-drag a track to shift it,
        right-click it to reverse it
        <span v-if="loading" class="multi-status" role="status">
          · Loading {{ loadedCount.toLocaleString() }} of {{ items.length.toLocaleString() }}...
        </span>
      </p>
      <!-- Actions of the caller on the compared items -->
      <slot name="actions" />
      <label class="switch" title="Show the Pfam domains on the genes, which are then grey">
        <input v-model="withDomains" type="checkbox" role="switch">
        <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
        Pfam domains
      </label>
    </div>

    <div ref="viewerContainer" class="viewer-container"></div>

    <div v-if="failures.length && !soloItem" class="error" role="alert">
      <p>Could not load the features of {{ failures.length }} {{ failures.length === 1 ? 'item' : 'items' }}:</p>
      <ul>
        <li v-for="failure in failures" :key="failure.label">{{ failure.label }}: {{ failure.error }}</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
// Several regions or protoclusters, possibly of different records, compared in one
// track viewer: one track each, shifted to start at 0, with the item's genes, or with
// its genes in grey and their Pfam domains on top. Only the features in the items'
// extents are fetched, of the shown types, in batches, so large selections never load
// whole records into the browser. Fetched features are kept by type while the viewer
// lives, so changing the selection or showing the domains only fetches what is new.
// Items may come from different sources, each fetched from its own provider.
// Clicking a track's label asks for its item to be inspected in the record viewer.
// Tracks can be shifted with Ctrl/Cmd-drag and reversed from their menu, to line items up
// by hand; their placements are the caller's, by item key, so it can keep them.
// Given a solo key, only that item's track is drawn, without the bar above it, at the
// scale of all items, to keep the viewer small beside the item's record.
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { TrackViewer } from '@/TrackViewer'
import type { TrackLabelMode } from '@/TrackViewer'
import type { Feature, PfamColorMap } from '@/services/dataProviders/types'
import type { MultiViewItem, MultiViewProvider } from '@/services/searchNavigation'
import {
  MULTI_VIEW_EXCLUDED_QUALIFIERS,
  MULTI_VIEW_FEATURE_TYPES,
  buildMultiViewData,
  itemLength,
  placedExtent,
  rangeKey
} from '@/services/multiView'
import type { MultiViewMode, MultiViewPlacements } from '@/services/multiView'

/** Most ranges fetched in one request; the tracks fill in after each. */
const BATCH_SIZE = 50
/** Where the choice to show domains is kept for the next visit. */
const MODE_KEY = 'bgc-viewer-multi-view-mode'

const props = withDefaults(defineProps<{
  /**
   * Fetches the features of items without a provider of their own. The Pfam colour map
   * of this provider, or else of the first item's, colours the domains.
   */
  dataProvider?: MultiViewProvider | null
  items: MultiViewItem[]
  /** What the items are, for the summary: 'region' or 'protocluster'. */
  itemKind?: string
  /** The key of the item shown in the record viewer, whose label is marked. */
  inspectedKey?: string | null
  /** How the tracks are shifted and reversed, by item key. */
  placements?: MultiViewPlacements
  /** The key of the only item to draw, without the bar; all are drawn without one. */
  soloKey?: string | null
}>(), {
  dataProvider: null,
  itemKind: 'item',
  inspectedKey: null,
  placements: () => ({}),
  soloKey: null
})

const emit = defineEmits<{
  (event: 'error', message: string): void
  (event: 'inspect', item: MultiViewItem): void
  /** The tracks were shifted or reversed; the placements of all tracks that are. */
  (event: 'update:placements', placements: MultiViewPlacements): void
}>()

const readMode = (): MultiViewMode => {
  try {
    return localStorage.getItem(MODE_KEY) === 'domains' ? 'domains' : 'genes'
  } catch {
    return 'genes'
  }
}

const mode = ref<MultiViewMode>(readMode())
const withDomains = computed({
  get: () => mode.value === 'domains',
  set: on => { mode.value = on ? 'domains' : 'genes' }
})
const types = computed(() => MULTI_VIEW_FEATURE_TYPES[mode.value])

// Sources are told apart by their provider, so equal record names of two sources don't mix
const providerIds = new WeakMap<object, number>()
let nextProviderId = 1
const providerOf = (item: MultiViewItem) => (item.provider ?? props.dataProvider)!
const providerId = (provider: MultiViewProvider) => {
  if (!providerIds.has(provider)) providerIds.set(provider, nextProviderId++)
  return providerIds.get(provider)!
}
/** Identifies an item's range in its source, so items of one range share its features. */
const cacheKey = (item: MultiViewItem) => `${providerId(providerOf(item))}|${rangeKey(item)}`

const viewerContainer = ref<HTMLElement | null>(null)
const loading = ref(false)
/** Features by range key and type; errors by range key for ranges whose record failed to load. */
const features = new Map<string, Map<string, Feature[]>>()
const errors = ref(new Map<string, string>())
const loadedCount = ref(0)
let pfamColors: PfamColorMap = {}
let pfamColorsLoaded = false
let viewer: TrackViewer | null = null
let viewerLength = 0
// The track order and label modes chosen in the viewer, kept when it is made anew
let trackOrder: string[] = []
let trackLabelModes: Record<string, TrackLabelMode> = {}
let loadRequest = 0

/** The only item drawn, when the solo key is one of the items. */
const soloItem = computed(() => props.items.find(item => item.key === props.soloKey) ?? null)
const drawnItems = () => (soloItem.value ? [soloItem.value] : props.items)

const unit = computed(() => `${props.itemKind}${props.items.length === 1 ? '' : 's'}`)

const failures = computed(() => props.items
  .filter(item => errors.value.has(cacheKey(item)))
  .map(item => ({ label: item.label, error: errors.value.get(cacheKey(item)) })))

/** The shown types not fetched yet for an item's range. */
const missingTypes = (item: MultiViewItem) => {
  const fetched = features.get(cacheKey(item))
  return types.value.filter(type => !fetched?.has(type))
}

/** The fetched features of the shown types of an item; undefined until they are all there. */
const featuresOf = (item: MultiViewItem) => {
  const fetched = features.get(cacheKey(item))
  if (!fetched || missingTypes(item).length > 0) return undefined
  return types.value.flatMap(type => fetched.get(type) ?? [])
}

const countLoaded = () => {
  loadedCount.value = props.items.filter(item => missingTypes(item).length === 0 || errors.value.has(cacheKey(item))).length
}

// The domain spans the longest item, and the tracks shifted beyond it, with some room
function domainOf(): [number, number] {
  const [low, high] = placedExtent(props.items, props.placements)
  const padding = (high - low) * 0.02
  return [low - padding, high + padding]
}

// Fit the viewer's domain to the items as placed now, showing what it showed
function fitDomain() {
  if (!viewer) return
  const domain = domainOf()
  const [start, end] = viewer.getConfig().domain
  if (domain[0] !== start || domain[1] !== end) viewer.setDomain(domain)
}

// A viewer is made anew when the longest item changes, and otherwise keeps its zoom as
// tracks come and go, and as they are shifted
function render() {
  if (!viewerContainer.value) return
  const length = Math.max(1, ...props.items.map(itemLength))
  if (!viewer || length !== viewerLength) {
    viewer?.destroy()
    viewer = new TrackViewer({
      container: viewerContainer.value,
      height: 400,
      domain: domainOf(),
      trackHeight: 34,
      // Zooming out stops at the longest item; zooming in goes down to about 100 bp
      zoomExtent: [1, Math.max(1000, length / 100)],
      showTrackLabels: true,
      hideEmptyTracks: false,
      trackOrder,
      onTrackOrderChange: order => { trackOrder = order },
      trackLabelModes,
      onTrackLabelModesChange: modes => { trackLabelModes = modes },
      shiftTracks: true,
      reverseTracks: true,
      trackPlacements: props.placements,
      onTrackPlacementsChange: placements => emit('update:placements', placements),
      onTrackLabelClick: track => {
        const item = props.items.find(candidate => candidate.key === track.id)
        if (item) emit('inspect', item)
      }
    })
    viewer.setSelectedTrack(props.inspectedKey)
    viewerLength = length
  } else {
    fitDomain()
  }
  viewer.setData(buildMultiViewData(drawnItems(), featuresOf, { mode: mode.value, pfamColors }))
}

watch(() => props.inspectedKey, key => viewer?.setSelectedTrack(key))

watch(soloItem, () => render())

// Placements changed in the viewer come back the same; others, as restored or forgotten
// with the selection, are applied. The domain grows with tracks shifted beyond it.
watch(() => props.placements, placements => {
  if (!viewer) return
  if (JSON.stringify(placements) !== JSON.stringify(viewer.getTrackPlacements())) {
    viewer.setTrackPlacements(placements)
  }
  fitDomain()
})

// The colours are fetched once, the first time domains are shown
async function loadPfamColors() {
  const provider = [props.dataProvider, ...props.items.map(item => item.provider)]
    .find(candidate => candidate?.getPfamColorMap)
  if (pfamColorsLoaded || !provider) return
  pfamColorsLoaded = true
  try {
    pfamColors = await provider.getPfamColorMap!()
  } catch {
    // The domains then get the default colour
  }
}

async function load() {
  const request = ++loadRequest
  render()
  countLoaded()

  // Each range once, however many items share it, grouped by source and by the types it
  // lacks: after showing the domains, the ranges of earlier items only lack those
  const missing = new Map<string, { provider: MultiViewProvider, types: string[], ranges: Map<string, MultiViewItem> }>()
  props.items.forEach(item => {
    const lacking = missingTypes(item)
    if (lacking.length === 0) return
    const provider = providerOf(item)
    const key = `${providerId(provider)}|${lacking.join(',')}`
    if (!missing.has(key)) missing.set(key, { provider, types: lacking, ranges: new Map() })
    missing.get(key)!.ranges.set(cacheKey(item), item)
  })
  const needsColors = mode.value === 'domains' && !pfamColorsLoaded
  if (missing.size === 0 && !needsColors) {
    loading.value = false
    return
  }

  loading.value = true
  try {
    if (needsColors) {
      await loadPfamColors()
      if (request !== loadRequest) return
      render()
    }
    for (const { provider, types: lacking, ranges } of missing.values()) {
      const items = [...ranges.values()]
      const id = providerId(provider)
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const batch = items.slice(i, i + BATCH_SIZE)
        const results = await provider.getFeaturesInRanges(batch, {
          types: lacking,
          excludeQualifiers: MULTI_VIEW_EXCLUDED_QUALIFIERS
        })
        // Features are kept even when the selection changed meanwhile; they may be asked again
        const failed = new Map(errors.value)
        results.forEach(result => {
          const key = `${id}|${rangeKey(result)}`
          if (result.error) {
            failed.set(key, result.error)
            return
          }
          if (!features.has(key)) features.set(key, new Map())
          const byType = features.get(key)!
          lacking.forEach(type => byType.set(type, result.features.filter(feature => feature.type === type)))
          failed.delete(key)
        })
        errors.value = failed
        if (request !== loadRequest) return
        render()
        countLoaded()
      }
    }
  } catch (error: any) {
    if (request !== loadRequest) return
    const message = error?.response?.data?.error || error?.message || 'Failed to load features'
    emit('error', `Failed to load features: ${message}`)
  } finally {
    if (request === loadRequest) loading.value = false
  }
}

watch(() => props.items.map(item => `${item.key}@${rangeKey(item)}`).join('\n'), () => { void load() })

watch(mode, value => {
  try {
    localStorage.setItem(MODE_KEY, value)
  } catch {
    // The choice then lasts while the viewer is open
  }
  void load()
})

onMounted(() => { void load() })

onUnmounted(() => {
  loadRequest += 1
  viewer?.destroy()
  viewer = null
})
</script>

<!-- The gene colours, by gene kind, as in the region viewer -->
<style src="./gene-type-styling.css"></style>

<style scoped>
/* The pane around the viewer scrolls it */
.multi-region-viewer {
  display: flex;
  flex-direction: column;
}

.multi-bar {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 6px;
}

.multi-summary {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: #52616d;
  font-size: 12px;
}

/* A switch: a checkbox drawn as a sliding thumb */
.switch {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  color: #30434f;
  cursor: pointer;
  font-size: 12px;
  user-select: none;
}

.switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.switch-track {
  position: relative;
  width: 26px;
  height: 14px;
  border-radius: 7px;
  background: #b9c4cc;
  transition: background 0.15s;
}

.switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 0.15s;
}

.switch input:checked + .switch-track {
  background: #1976d2;
}

.switch input:checked + .switch-track .switch-thumb {
  transform: translateX(12px);
}

.switch input:focus-visible + .switch-track {
  outline: 2px solid #1976d2;
  outline-offset: 2px;
}

.multi-status {
  font-style: italic;
}

.viewer-container {
  width: 100%;
  flex-shrink: 0;
  padding-bottom: 8px;
  border: 1px solid #e0e0e0;
  border-radius: 6px;
  margin-bottom: 8px;
  background: white;
}

.error {
  padding: 8px;
  border-radius: 4px;
  background: #ffebee;
  color: #d32f2f;
  font-size: 13px;
}

/* The mark after the label of a reversed track */
.viewer-container :deep(.track-reversed-icon) {
  color: #687681;
}

/* Labels open their item in the record viewer; the inspected one is marked */
.viewer-container :deep(.track-label-group.clickable) {
  cursor: pointer;
}

.viewer-container :deep(.track-label-group.clickable:hover .track-label),
.viewer-container :deep(.track-label-group.clickable:focus-visible .track-label) {
  fill: #1976d2;
  text-decoration: underline;
}

.viewer-container :deep(.track-label-group:focus) {
  outline: none;
}

.viewer-container :deep(.track-label-group.selected .track-label) {
  fill: #145f92;
  font-weight: 700;
}

.error p,
.error ul {
  margin: 0;
}

.error ul {
  padding-left: 18px;
}
</style>
