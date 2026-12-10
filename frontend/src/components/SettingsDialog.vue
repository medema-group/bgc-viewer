<template>
  <TabbedDialog
    :open="open"
    title="Settings"
    :tabs="tabs"
    :tab="tab"
    @update:tab="emit('update:tab', $event)"
    @close="emit('close')"
  >
    <template #index>
      <!-- Index selection stays mounted, as it reopens the last used index on startup -->
      <IndexSelection
        v-show="!creation"
        :index-path="indexPath"
        @index-changed="emit('index-changed', $event)"
        @create-index-for-folder="startCreation"
      />
      <IndexCreation
        v-if="creation"
        :folder-path="creation.folderPath"
        :index-path="creation.indexPath"
        :available-files="creation.availableFiles"
        :is-loading-files="creation.isLoadingFiles"
        :needs-preprocessing="creation.needsPreprocessing"
        @preprocessing-completed="finishCreation"
        @folder-changed="creation.folderPath = $event"
        @cancel="creation = null"
      />
    </template>
    <template #api>
      <!-- Anew on every opening, so it starts from the API in use -->
      <ApiSettings v-if="open" />
    </template>
  </TabbedDialog>
</template>

<script setup lang="ts">
// The settings of the viewer: which index is open, where the API gives access to its file
// system, and which API is used, where another one may be chosen. See settingsTabs.
import { computed, ref } from 'vue'
import ApiSettings from './ApiSettings.vue'
import IndexCreation from './IndexCreation.vue'
import IndexSelection from './IndexSelection.vue'
import TabbedDialog from './TabbedDialog.vue'
import { settingsTabs } from '@/services/settings'

defineProps<{
  open: boolean
  /** The shown tab: 'index' or 'api'. */
  tab: string
  /** The open index. */
  indexPath: string
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'update:tab', tab: string): void
  (event: 'index-changed', indexPath: string): void
}>()

const tabs = computed(settingsTabs)

interface Creation {
  folderPath: string
  indexPath: string
  availableFiles: unknown[]
  isLoadingFiles: boolean
  needsPreprocessing: boolean
}

/** The index being created, in place of the selection of one. */
const creation = ref<Creation | null>(null)

function startCreation({ folderPath, indexPath, files }: { folderPath: string; indexPath?: string; files: Partial<Creation> }) {
  creation.value = {
    folderPath,
    indexPath: indexPath || '',
    availableFiles: files.availableFiles || [],
    isLoadingFiles: files.isLoadingFiles || false,
    needsPreprocessing: files.needsPreprocessing || false
  }
}

function finishCreation(indexPath: string) {
  creation.value = null
  emit('index-changed', indexPath)
}
</script>
