// What users can set, which depends on the API in use and on the viewer's configuration.
import { apiConnection } from '@/services/api'

/** The tabs of the settings; none when there is nothing to set. */
export function settingsTabs(): { id: string; label: string }[] {
  return [
    // Public mode serves one fixed index
    ...(apiConnection.publicMode ? [] : [{ id: 'index', label: 'Index' }]),
    ...(apiConnection.allowCustom ? [{ id: 'api', label: 'API' }] : [])
  ]
}
