<template>
  <AppDialog :open="open" :title="title" @close="emit('close')">
    <nav class="dialog-tabs" :aria-label="title">
      <button
        v-for="{ id, label } in tabs"
        :key="id"
        type="button"
        :class="{ active: active === id }"
        :aria-current="active === id ? 'page' : undefined"
        @click="emit('update:tab', id)"
      >
        {{ label }}
      </button>
    </nav>

    <!-- Every pane stays mounted, like the dialog itself -->
    <div v-for="{ id } in tabs" v-show="active === id" :key="id" class="dialog-pane">
      <slot :name="id" />
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
// A dialog with tabs, each of which fills the slot named after it. Like the dialog, the
// panes stay mounted while hidden, so what they hold keeps its state.
import { computed } from 'vue'
import AppDialog from './AppDialog.vue'

const props = defineProps<{
  open: boolean
  title: string
  tabs: { id: string; label: string }[]
  /** The shown tab; the first one when it is not among the tabs. */
  tab: string
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'update:tab', tab: string): void
}>()

const active = computed(() => (props.tabs.some(({ id }) => id === props.tab) ? props.tab : props.tabs[0]?.id))
</script>

<style scoped>
.dialog-tabs {
  display: flex;
  gap: 20px;
  padding: 0 18px;
  border-bottom: 1px solid #dce3e8;
}

.dialog-tabs button {
  padding: 10px 1px 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: #5b6973;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
}

.dialog-tabs button.active {
  border-bottom-color: #1976b5;
  color: #145f92;
}

.dialog-tabs button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.dialog-pane {
  padding: 4px 6px 10px;
}
</style>
