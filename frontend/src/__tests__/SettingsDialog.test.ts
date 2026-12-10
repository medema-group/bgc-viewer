import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import { apiConnection } from '@/services/api'

vi.mock('@/services/api', async () => {
  const { reactive } = await import('vue')
  return { apiConnection: reactive({}), chooseApi: vi.fn(), returnToDefaultApi: vi.fn() }
})

const IndexSelection = defineComponent({
  name: 'IndexSelection', props: ['indexPath'], emits: ['index-changed', 'create-index-for-folder'], template: '<div class="selection" />'
})
const IndexCreation = defineComponent({
  name: 'IndexCreation',
  props: ['folderPath', 'indexPath', 'availableFiles', 'isLoadingFiles', 'needsPreprocessing'],
  emits: ['preprocessing-completed', 'folder-changed', 'cancel'],
  template: '<div class="creation" />'
})

const mountSettings = (props = {}) => mount(SettingsDialog, {
  props: { open: true, tab: 'index', indexPath: '', ...props },
  global: { stubs: { IndexSelection, IndexCreation } }
})
const tabs = (wrapper: ReturnType<typeof mountSettings>) => wrapper.findAll('.dialog-tabs button')

describe('SettingsDialog', () => {
  beforeEach(() => {
    Object.assign(apiConnection, {
      state: 'connected', url: '', custom: false, allowCustom: true, publicMode: false, apiVersion: '1.0', backendVersion: '1', error: ''
    })
  })

  it('has a tab for what can be set, and shows the asked one', async () => {
    const wrapper = mountSettings()
    expect(tabs(wrapper).map(tab => tab.text())).toEqual(['Index', 'API'])
    expect(wrapper.get('.dialog-tabs .active').text()).toBe('Index')
    await tabs(wrapper)[1].trigger('click')
    expect(wrapper.emitted('update:tab')).toEqual([['api']])
    await wrapper.setProps({ tab: 'api' })
    expect(wrapper.get('.dialog-tabs .active').text()).toBe('API')
  })

  it('only offers what the viewer and the API allow', async () => {
    const wrapper = mountSettings()
    apiConnection.publicMode = true
    await nextTick()
    // The index tab was asked for, but there is none
    expect(wrapper.get('.dialog-tabs .active').text()).toBe('API')
    expect(wrapper.find('.selection').exists()).toBe(false)

    Object.assign(apiConnection, { publicMode: false, allowCustom: false })
    await nextTick()
    expect(tabs(wrapper).map(tab => tab.text())).toEqual(['Index'])
  })

  it('keeps the index selection while closed, which reopens the last index on startup', () => {
    expect(mountSettings({ open: false }).find('.selection').exists()).toBe(true)
  })

  it('creates an index in place of the selection, and opens it', async () => {
    const wrapper = mountSettings()
    const files = { availableFiles: ['a.json'], isLoadingFiles: false, needsPreprocessing: true }
    wrapper.getComponent(IndexSelection).vm.$emit('create-index-for-folder', { folderPath: '/data', files })
    await nextTick()
    const creation = wrapper.getComponent(IndexCreation)
    expect(creation.props()).toEqual({ folderPath: '/data', indexPath: '', ...files })
    creation.vm.$emit('folder-changed', '/other')
    await nextTick()
    expect(creation.props('folderPath')).toBe('/other')

    creation.vm.$emit('preprocessing-completed', '/other/attributes.db')
    await nextTick()
    expect(wrapper.find('.creation').exists()).toBe(false)
    expect(wrapper.emitted('index-changed')).toEqual([['/other/attributes.db']])
  })
})
