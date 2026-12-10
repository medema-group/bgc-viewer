<template>
  <AppDialog :open="open" title="API" width="min(560px, 100%)" @close="emit('close')">
    <div class="api">
      <p class="api-about">
        The viewer gets its index, searches and records from an API. Connecting to another
        one only changes where this data comes from, not the viewer itself. Files loaded
        under External data stay in the browser, and need no API.
      </p>

      <dl class="api-current">
        <dt>Address</dt>
        <dd>{{ apiConnection.url || 'This server' }}<span v-if="!apiConnection.custom"> (default)</span></dd>
        <dt>Status</dt>
        <dd role="status">
          <template v-if="apiConnection.state === 'connecting'">Connecting...</template>
          <template v-else-if="apiConnection.state === 'connected'">
            Connected, API version {{ apiConnection.apiVersion }} (backend {{ apiConnection.backendVersion }})
          </template>
          <span v-else class="api-error">{{ apiConnection.error }}</span>
        </dd>
      </dl>

      <form class="api-form" novalidate @submit.prevent="submit">
        <label :for="inputId">Connect to another API</label>
        <div class="api-row">
          <input
            :id="inputId"
            v-model="address"
            type="url"
            placeholder="https://bgc-viewer.example.org"
            spellcheck="false"
            autocomplete="off"
            :aria-describedby="noteId"
            :aria-invalid="Boolean(error)"
          />
          <button type="submit" class="primary" :disabled="busy || !address.trim()">
            {{ busy ? 'Connecting...' : 'Connect' }}
          </button>
        </div>
        <p v-if="error" class="api-error" role="alert">{{ error }}</p>
        <p :id="noteId" class="api-note">
          The page reloads to connect. Only use APIs you trust: they receive your
          searches, and the genes you compare in clinker.
        </p>
      </form>

      <button v-if="apiConnection.custom" type="button" class="api-default" @click="returnToDefaultApi">
        Return to the default API
      </button>
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
// Shows the API in use, and lets the user connect to another one or return to the
// default. Only offered where the viewer's settings allow it.
import { ref, useId, watch } from 'vue'
import AppDialog from './AppDialog.vue'
import { apiConnection, chooseApi, returnToDefaultApi } from '@/services/api'

const props = defineProps<{ open: boolean }>()

const emit = defineEmits<{
  (event: 'close'): void
}>()

const inputId = useId()
const noteId = useId()
const address = ref('')
const busy = ref(false)
const error = ref('')

watch(() => props.open, open => {
  if (!open) return
  address.value = apiConnection.custom ? apiConnection.url : ''
  error.value = ''
}, { immediate: true })

async function submit() {
  if (busy.value || !address.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    await chooseApi(address.value)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.api {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 16px;
  padding: 14px 18px 18px;
  color: #263442;
  font-size: 13px;
}

.api-about,
.api-note {
  margin: 0;
  color: #52616d;
}

.api-note {
  font-size: 12px;
}

.api-current {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 14px;
  margin: 0;
}

.api-current dt {
  color: #52616d;
}

.api-current dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.api-form {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 6px;
}

.api-form label {
  font-weight: 600;
}

.api-row {
  display: flex;
  gap: 8px;
}

.api-row input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid #aebbc4;
  border-radius: 4px;
  color: inherit;
  font: inherit;
}

.api button {
  height: 34px;
  padding: 0 14px;
  border: 1px solid #aebbc4;
  border-radius: 4px;
  background: #fff;
  color: #30434f;
  cursor: pointer;
  font: inherit;
  font-weight: 600;
}

.api button:hover:not(:disabled) {
  background: #edf2f5;
}

.api button.primary {
  border-color: #1976b5;
  background: #1976b5;
  color: #fff;
}

.api button.primary:hover:not(:disabled) {
  background: #145f92;
}

.api button:disabled {
  cursor: default;
  opacity: 0.6;
}

.api-row input:focus-visible,
.api button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.api-error {
  margin: 0;
  color: #b3261e;
  overflow-wrap: anywhere;
}
</style>
