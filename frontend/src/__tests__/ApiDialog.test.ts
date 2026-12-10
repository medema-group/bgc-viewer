import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ApiDialog from '@/components/ApiDialog.vue'
import { apiConnection, chooseApi, returnToDefaultApi } from '@/services/api'

vi.mock('@/services/api', async () => {
  const { reactive } = await import('vue')
  return { apiConnection: reactive({}), chooseApi: vi.fn(), returnToDefaultApi: vi.fn() }
})

describe('ApiDialog', () => {
  beforeEach(() => {
    vi.mocked(chooseApi).mockReset()
    Object.assign(apiConnection, { state: 'connected', url: '', custom: false, apiVersion: '1.0', backendVersion: '1.2.3', error: '' })
  })

  it('shows the default API, without a way to return to it', () => {
    const wrapper = mount(ApiDialog, { props: { open: true } })
    expect(wrapper.text()).toContain('This server (default)')
    expect(wrapper.text()).toContain('Connected, API version 1.0 (backend 1.2.3)')
    expect(wrapper.find('.api-default').exists()).toBe(false)
  })

  it('returns from a chosen API to the default, also when it is unavailable', async () => {
    Object.assign(apiConnection, { state: 'unavailable', url: 'https://other.example.org', custom: true, error: 'Could not reach it' })
    const wrapper = mount(ApiDialog, { props: { open: true } })
    expect(wrapper.get('[role="status"]').text()).toBe('Could not reach it')
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('https://other.example.org')
    await wrapper.get('.api-default').trigger('click')
    expect(returnToDefaultApi).toHaveBeenCalledTimes(1)
  })

  it('connects to a typed API, and shows why it cannot', async () => {
    vi.mocked(chooseApi).mockRejectedValue(new Error('No BGC Viewer API at https://x.org'))
    const wrapper = mount(ApiDialog, { props: { open: true } })
    expect(wrapper.get('.primary').attributes('disabled')).toBeDefined()
    await wrapper.get('input').setValue('https://x.org')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(chooseApi).toHaveBeenCalledWith('https://x.org')
    expect(wrapper.get('[role="alert"]').text()).toBe('No BGC Viewer API at https://x.org')
    expect(wrapper.get('.primary').text()).toBe('Connect')
  })
})
