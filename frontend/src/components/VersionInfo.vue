<template>
  <div class="version-info">
    v{{ FRONTEND_VERSION }}
    <button type="button" class="version-button" aria-label="Version information" :aria-describedby="tooltipId">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 7.4v3.8" />
        <circle class="dot" cx="8" cy="4.9" r="0.5" />
      </svg>
    </button>
    <dl :id="tooltipId" class="versions" role="tooltip">
      <dt>Viewer</dt>
      <dd>v{{ FRONTEND_VERSION }}</dd>
      <dt>Backend</dt>
      <dd>{{ versionText(apiConnection.backendVersion) }}</dd>
      <dt>API</dt>
      <dd>{{ versionText(apiConnection.apiVersion) }}</dd>
    </dl>
  </div>
</template>

<script setup lang="ts">
// The version of the viewer, with those of the API it is connected to and of the backend
// that provides it in a tooltip, shown on hover or keyboard focus.
import { useId } from 'vue'
import { FRONTEND_VERSION, apiConnection } from '@/services/api'

const tooltipId = useId()

const versionText = (version: string) => {
  if (apiConnection.state === 'connecting') return 'connecting...'
  if (apiConnection.state === 'unavailable') return 'not connected'
  return version ? `v${version}` : 'unknown'
}
</script>

<style scoped>
.version-info {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #666;
  font-size: 0.9rem;
  font-weight: 500;
  white-space: nowrap;
}

.version-button {
  display: inline-flex;
  width: 22px;
  height: 22px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #52616d;
  cursor: help;
}

.version-button:hover {
  background: #edf2f5;
}

.version-button:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 1px;
}

.version-button svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-width: 1.5;
}

.version-button .dot {
  fill: currentColor;
}

.versions {
  position: absolute;
  z-index: 20;
  top: calc(100% + 6px);
  right: 0;
  display: none;
  grid-template-columns: auto auto;
  gap: 2px 12px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid #dce3e8;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 4px 12px rgba(38, 52, 66, 0.15);
  color: #30434f;
  font-size: 12px;
  line-height: 1.5;
}

.version-info:hover .versions,
.version-info:focus-within .versions {
  display: grid;
}

.versions dt {
  color: #687681;
}

.versions dd {
  margin: 0;
}

/* The header wraps, with the links and the version at the left */
@media (max-width: 900px) {
  .versions {
    right: auto;
    left: 0;
  }
}
</style>
