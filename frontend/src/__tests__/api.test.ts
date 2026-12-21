import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'

// The page is served from http://localhost:3000
const VERSION = { name: 'BGC Viewer', version: '1.2.3', api_version: '1.0' }
const STATUS = { public_mode: false, clinker_enabled: true }

type Answer = { data: unknown; status?: number; headers?: Record<string, string> } | 'unreachable'

describe('api', () => {
  let apiModule: typeof import('@/services/api')
  let requests: { url: string; session?: string }[]
  let answers: Record<string, Answer>
  let config: unknown
  const reload = vi.fn()
  const defaultAdapter = axios.defaults.adapter

  beforeEach(async () => {
    requests = []
    config = { apiUrl: '', allowCustomApi: true }
    answers = { '/api/version': { data: VERSION }, '/api/status': { data: STATUS } }
    localStorage.clear()
    reload.mockReset()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () =>
      config === undefined ? new Response('', { status: 404 }) : new Response(JSON.stringify(config))))
    vi.stubGlobal('location', { origin: 'http://localhost:3000', protocol: 'http:', reload })
    const adapter = async (request: InternalAxiosRequestConfig) => {
      const url = `${request.baseURL ?? ''}${request.url}`
      requests.push({ url, session: request.headers.get('X-BGC-Viewer-Session') as string | undefined })
      const answer = answers[url] ?? answers[url.replace(/^https?:\/\/[^/]+/, '')]
      if (!answer || answer === 'unreachable') throw new AxiosError('Network Error')
      const response = { data: answer.data, status: answer.status ?? 200, statusText: '', headers: answer.headers ?? {}, config: request }
      if (response.status >= 400) throw new AxiosError('Failed', '', request, null, response as any)
      return response
    }
    axios.defaults.adapter = adapter as any
    vi.resetModules()
    vi.doMock('axios', () => ({ default: axios }))
    apiModule = await import('@/services/api')
  })

  afterEach(() => {
    axios.defaults.adapter = defaultAdapter
    vi.doUnmock('axios')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const start = async () => {
    await apiModule.initApi()
    await apiModule.apiSettled()
    return apiModule.apiConnection
  }

  it('normalizes typed URLs', () => {
    const { normalizeApiUrl } = apiModule
    expect(normalizeApiUrl(' https://bgc.example.org/ ')).toBe('https://bgc.example.org')
    expect(normalizeApiUrl('https://example.org/bgc-viewer/api/?a=1#x')).toBe('https://example.org/bgc-viewer')
    expect(normalizeApiUrl('bgc.example.org:8000')).toBe('https://bgc.example.org:8000')
    expect(normalizeApiUrl('localhost:5005')).toBe('http://localhost:5005')
    expect(normalizeApiUrl('http://localhost:3000/')).toBe('')
    expect(normalizeApiUrl('')).toBe('')
    for (const invalid of ['ftp://example.org', 'javascript:alert(1)', 'https://user:pass@example.org', 'not a url']) {
      expect(() => normalizeApiUrl(invalid), invalid).toThrow('Not a valid URL')
    }
  })

  it('accepts APIs with the same major version and no older minor one', () => {
    const { isCompatibleApi } = apiModule
    expect(isCompatibleApi('1.2', '1.2')).toBe(true)
    expect(isCompatibleApi('1.10', '1.2')).toBe(true)
    expect(isCompatibleApi('1.1', '1.2')).toBe(false)
    expect(isCompatibleApi('2.2', '1.2')).toBe(false)
    expect(isCompatibleApi('', '1.2')).toBe(false)
  })

  it('connects to the server of the page by default', async () => {
    expect(await start()).toMatchObject({
      state: 'connected', url: '', custom: false, allowCustom: true,
      apiVersion: '1.0', backendVersion: '1.2.3', publicMode: false, clinkerEnabled: true
    })
    expect(apiModule.apiUrl('/api/mibig/x')).toBe('/api/mibig/x')
  })

  it('works without a config.json', async () => {
    config = undefined
    expect(await start()).toMatchObject({ state: 'connected', url: '', allowCustom: true })
  })

  it('uses the default API of config.json', async () => {
    config = { apiUrl: 'https://bgc.example.org/' }
    expect(await start()).toMatchObject({ state: 'connected', url: 'https://bgc.example.org', custom: false, allowCustom: true })
  })

  it('keeps the switch of a config.json whose URL is wrong', async () => {
    config = { apiUrl: 'ftp://nowhere', allowCustomApi: false }
    expect(await start()).toMatchObject({ url: '', allowCustom: false })
  })

  it.each([
    ['nothing answers', 'unreachable' as const, 'Could not reach this server'],
    ['there is no API', { data: 'Not found', status: 404 }, 'No BGC Viewer API'],
    ['a static host answers with its page', { data: '<!doctype html>' }, 'No BGC Viewer API'],
    ['the API has no version', { data: { ...VERSION, api_version: undefined } }, 'Update the backend'],
    ['the API has a newer major version', { data: { ...VERSION, api_version: '2.0' } }, 'Update the viewer']
  ])('is unavailable when %s', async (_, answer, error) => {
    answers['/api/version'] = answer
    const connection = await start()
    expect(connection).toMatchObject({ state: 'unavailable', publicMode: true, clinkerEnabled: false })
    expect(connection.error).toContain(error)
  })

  it('connects to a chosen API after a reload, and returns to the default', async () => {
    await start()
    await apiModule.chooseApi('https://other.example.org/')
    expect(reload).toHaveBeenCalledTimes(1)
    // The API in use stays until the page is loaded again
    expect(apiModule.apiConnection.url).toBe('')

    expect(await start()).toMatchObject({ state: 'connected', url: 'https://other.example.org', custom: true })
    expect(apiModule.apiUrl('/api/mibig/x')).toBe('https://other.example.org/api/mibig/x')

    apiModule.returnToDefaultApi()
    expect(reload).toHaveBeenCalledTimes(2)
    expect(await start()).toMatchObject({ url: '', custom: false })
  })

  it('does not keep an API that cannot be used', async () => {
    await start()
    answers['https://other.example.org/api/version'] = 'unreachable'
    await expect(apiModule.chooseApi('https://other.example.org')).rejects.toThrow('BGCV_ALLOWED_ORIGINS allows http://localhost:3000')
    expect(localStorage.getItem(apiModule.API_STORAGE_KEY)).toBeNull()
    expect(reload).not.toHaveBeenCalled()
  })

  it('tells that https pages cannot use an API over http, except on this computer', async () => {
    vi.stubGlobal('location', { origin: 'https://viewer.example.org', protocol: 'https:', reload })
    await expect(apiModule.probeApi('http://other.example.org')).rejects.toThrow('an API over https')
    await expect(apiModule.probeApi('http://localhost:5005')).resolves.toMatchObject({ backendVersion: '1.2.3' })
  })

  it('ignores a chosen API, and takes none, where that is switched off', async () => {
    localStorage.setItem(apiModule.API_STORAGE_KEY, 'https://other.example.org')
    config = { apiUrl: '', allowCustomApi: false }
    expect(await start()).toMatchObject({ url: '', custom: false, allowCustom: false })
    expect(requests.map(request => request.url)).toEqual(['/api/version', '/api/status'])
    await expect(apiModule.chooseApi('https://third.example.org')).rejects.toThrow('does not allow')
  })

  it('keeps the session of another origin by a header, and not on its own', async () => {
    await start()
    await apiModule.api.get('/api/status')
    expect(requests.at(-1)!.session).toBeUndefined()

    localStorage.setItem(apiModule.API_STORAGE_KEY, 'https://other.example.org')
    await start()
    answers['/api/load-entry'] = { data: {}, headers: { 'x-bgc-viewer-session': 'the-session' } }
    await apiModule.api.post('/api/load-entry', {})
    await apiModule.api.get('/api/status')
    expect(requests.slice(-2)).toEqual([
      { url: 'https://other.example.org/api/load-entry', session: 'new' },
      { url: 'https://other.example.org/api/status', session: 'the-session' }
    ])
  })

  it('stores what belongs to an API apart from others', async () => {
    await start()
    apiModule.apiStorage()!.setItem('index', 'a')
    expect(localStorage.getItem('index')).toBe('a')

    localStorage.setItem(apiModule.API_STORAGE_KEY, 'https://other.example.org')
    await start()
    expect(apiModule.apiStorage()!.getItem('index')).toBeNull()
    apiModule.apiStorage()!.setItem('index', 'b')
    expect(localStorage.getItem('index')).toBe('a')
  })
})
