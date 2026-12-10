import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import VersionInfo from '@/components/VersionInfo.vue'
import { apiConnection } from '@/services/api'

vi.mock('@/services/api', async () => {
  const { reactive } = await import('vue')
  return { FRONTEND_VERSION: '0.3.7', apiConnection: reactive({}) }
})

describe('VersionInfo', () => {
  it.each([
    ['connecting', '', '', ['v0.3.7', 'connecting...', 'connecting...']],
    ['connected', '0.4.1', '1.0', ['v0.3.7', 'v0.4.1', 'v1.0']],
    ['unavailable', '', '', ['v0.3.7', 'not connected', 'not connected']]
  ] as const)('tells the versions when %s', (state, backendVersion, apiVersion, versions) => {
    Object.assign(apiConnection, { state, backendVersion, apiVersion })
    const wrapper = mount(VersionInfo)
    const tooltip = wrapper.get(`#${wrapper.get('button').attributes('aria-describedby')}`)
    expect(tooltip.attributes('role')).toBe('tooltip')
    expect(tooltip.findAll('dt').map(term => term.text())).toEqual(['Viewer', 'Backend', 'API'])
    expect(tooltip.findAll('dd').map(version => version.text())).toEqual(versions)
  })
})
