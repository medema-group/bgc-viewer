<template>
  <!-- Every loader stays mounted: uploads and entries restore from browser storage,
       and accessions in the URL are added on startup, before the dialog is opened. -->
  <TabbedDialog v-model:tab="active" :open="open" title="Load data" :tabs="tabs" @close="emit('close')">
    <template #[UPLOAD_SOURCE]>
      <FileUpload @files-loaded="emit('loaded', UPLOAD_SOURCE, $event)" />
    </template>
    <template v-for="(_, source) in EXTERNAL_SOURCES" :key="source" #[source]>
      <AccessionLoader
        :source="source"
        :add-accessions="initialAccessions[source] ?? []"
        @files-loaded="(files, options) => emit('loaded', source, files, options)"
      />
    </template>
  </TabbedDialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import AccessionLoader, { type AccessionLoadOptions } from './AccessionLoader.vue'
import FileUpload from './FileUpload.vue'
import TabbedDialog from './TabbedDialog.vue'
import { UPLOAD_SOURCE, sourceLabel, type LoadedFile } from '@/composables/useExternalRecords'
import { EXTERNAL_SOURCES } from '@/services/externalSources'

withDefaults(defineProps<{
  open: boolean
  /** Accessions per external source to add on startup, as from the page URL. */
  initialAccessions?: Record<string, string[]>
}>(), {
  initialAccessions: () => ({})
})

const emit = defineEmits<{
  (event: 'close'): void
  /** All files of a source, and which of them to select. */
  (event: 'loaded', source: string, files: LoadedFile[], options?: AccessionLoadOptions): void
}>()

const tabs = [
  { id: UPLOAD_SOURCE, label: 'Upload files' },
  ...Object.keys(EXTERNAL_SOURCES).map(source => ({ id: source, label: sourceLabel(source) }))
]

const active = ref(UPLOAD_SOURCE)
</script>
