// The API that the app gets its data from: the default one, or one that the user chose.
// Only the API changes with that choice; the app itself stays the one of this page, also
// when the page is served by a backend with an API of its own.
//
// The default one, and whether users may choose another, come from config.json beside
// the page. A backend that serves the page makes it from its own settings; on another
// server, it is the file of the build. A chosen API is kept in the browser, and the page
// is loaded anew for it, so nothing of the previous one stays behind.
//
// The app also works without an API, with files loaded in the browser.
import axios, { type AxiosInstance } from 'axios'
import { reactive } from 'vue'

declare const __APP_VERSION__: string

/** Version of this frontend, from its package.json. */
export const FRONTEND_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
/**
 * The REST API version that this frontend needs, as major.minor. An API fits when its
 * API_VERSION (backend/bgc_viewer/__init__.py) has the same major version, and the same or
 * a later minor one.
 */
export const REQUIRED_API_VERSION = '1.0'

/** Where the chosen API is kept in the browser. */
export const API_STORAGE_KEY = 'bgc-viewer-api'
/** Carries the session of an API on another origin, where cookies may not reach. */
export const SESSION_HEADER = 'X-BGC-Viewer-Session'

const PROBE_TIMEOUT = 10_000
const CONFIG_TIMEOUT = 5_000

export interface AppConfig {
  /** The address of the default API; empty for the server that the page came from. */
  apiUrl: string
  /** Whether users may connect to another API. */
  allowCustomApi: boolean
}

export interface ApiInfo {
  apiVersion: string
  /** Version of the backend that provides the API. */
  backendVersion: string
  publicMode: boolean
  clinkerEnabled: boolean
}

export interface ApiConnection extends ApiInfo {
  state: 'connecting' | 'connected' | 'unavailable'
  /** Why there is no connection, when unavailable. */
  error: string
  /** The address of the API in use; empty for the server that the page came from. */
  url: string
  /** Whether it is the user's choice, and not the default. */
  custom: boolean
  allowCustom: boolean
}

const NOT_CONNECTED: ApiInfo = { apiVersion: '', backendVersion: '', publicMode: true, clinkerEnabled: false }

export const apiConnection = reactive<ApiConnection>({
  ...NOT_CONNECTED,
  state: 'connecting',
  error: '',
  url: '',
  custom: false,
  allowCustom: false
})

let defaultUrl = ''

const isLoopback = (hostname: string) => /^(localhost|127(\.\d+){3}|\[::1\])$/i.test(hostname)
const isCrossOrigin = (url: string) => Boolean(url) && new URL(url).origin !== window.location.origin

/**
 * The address of an API as typed, with or without its /api path: http(s), https when left
 * out (http for this computer). Empty for the page's own server.
 */
export function normalizeApiUrl(value: string): string {
  const typed = value.trim()
  if (!typed) return ''
  const invalid = new Error(`Not a valid URL: ${typed}`)
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw invalid
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) throw invalid
  if (!/:\/\//.test(typed) && isLoopback(url.hostname)) url = new URL(`http://${typed}`)
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
  const normalized = `${url.origin}${path}`
  return normalized === window.location.origin ? '' : normalized
}

/** Whether an API of this version offers what this frontend needs. */
export function isCompatibleApi(offered: string, required = REQUIRED_API_VERSION): boolean {
  const [offeredMajor, offeredMinor] = offered.split('.').map(Number)
  const [requiredMajor, requiredMinor] = required.split('.').map(Number)
  return offeredMajor === requiredMajor && offeredMinor >= requiredMinor
}

function incompatibleMessage(place: string, apiVersion: string, backendVersion: string): string {
  const offered = apiVersion ? `has version ${apiVersion}` : 'is from before API versions'
  const apiIsNewer = Number(apiVersion.split('.')[0]) > Number(REQUIRED_API_VERSION.split('.')[0])
  return `The API of ${place} ${offered}, but this viewer (version ${FRONTEND_VERSION}) needs ${REQUIRED_API_VERSION}. `
    + `Update the ${apiIsNewer ? 'viewer' : `backend that provides it (version ${backendVersion || 'unknown'})`} to connect.`
}

/** Asks an API what it is. Throws an error that tells the user why it can not be used. */
export async function probeApi(url: string): Promise<ApiInfo> {
  const place = url || 'this server'
  if (window.location.protocol === 'https:' && url.startsWith('http:') && !isLoopback(new URL(url).hostname)) {
    throw new Error(`This page came over https, so the browser only lets it connect to an API over https, not to ${url}`)
  }
  const get = (path: string) => axios.get(`${url}${path}`, { timeout: PROBE_TIMEOUT })
  let version: any
  let status: any
  try {
    version = (await get('/api/version')).data
    if (version?.name === 'BGC Viewer' && isCompatibleApi(String(version.api_version ?? ''))) {
      status = (await get('/api/status')).data
    }
  } catch (error: any) {
    if (error?.response) {
      throw new Error(`No BGC Viewer API at ${place} (HTTP ${error.response.status})`)
    }
    throw new Error(`Could not reach ${place}.${isCrossOrigin(url)
      ? ` Check that it is running, and that its BGCV_ALLOWED_ORIGINS allows ${window.location.origin}.`
      : ''}`)
  }
  // A static host may answer any path with its page
  if (version?.name !== 'BGC Viewer') throw new Error(`No BGC Viewer API at ${place}`)
  const apiVersion = String(version.api_version ?? '')
  if (!isCompatibleApi(apiVersion)) throw new Error(incompatibleMessage(place, apiVersion, String(version.version ?? '')))
  return {
    apiVersion,
    backendVersion: String(version.version ?? ''),
    // Without an answer, local mode's access to the file system is not offered
    publicMode: status?.public_mode !== false,
    clinkerEnabled: status?.clinker_enabled === true
  }
}

/**
 * A client whose session on another origin is kept by a header, as browsers may not send
 * cookies there. On the page's own origin, the session is kept by a cookie.
 */
export function createApiClient(baseURL = ''): AxiosInstance {
  const client = axios.create({ baseURL })
  let sessionId = 'new'
  client.interceptors.request.use(config => {
    if (isCrossOrigin(client.defaults.baseURL ?? '')) config.headers.set(SESSION_HEADER, sessionId)
    return config
  })
  client.interceptors.response.use(response => {
    sessionId = response.headers[SESSION_HEADER.toLowerCase()] || sessionId
    return response
  })
  return client
}

/** Client of the API in use, for paths such as '/api/status'. */
export const api = createApiClient()

/** The full URL of a path of the API in use, for requests that are not made with the client. */
export const apiUrl = (path: string) => `${apiConnection.url}${path}`

/** The user's storage, or null when the browser does not give it. */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * The browser storage for what belongs to the API in use, such as its index and the
 * searches on it, apart from those of other APIs.
 */
export function apiStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  const storage = browserStorage()
  if (!storage) return null
  const keyOf = (key: string) => (apiConnection.url ? `${key}@${apiConnection.url}` : key)
  return {
    getItem: key => storage.getItem(keyOf(key)),
    setItem: (key, value) => storage.setItem(keyOf(key), value)
  }
}

async function loadConfig(): Promise<AppConfig> {
  const base = import.meta.env.BASE_URL || '/'
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/config.json`, {
      cache: 'no-cache',
      signal: AbortSignal.timeout(CONFIG_TIMEOUT)
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const config = await response.json()
    let url = ''
    try {
      url = normalizeApiUrl(String(config.apiUrl ?? ''))
    } catch (error) {
      console.warn('Ignoring the apiUrl of config.json:', error)
    }
    return { apiUrl: url, allowCustomApi: config.allowCustomApi !== false }
  } catch (error) {
    console.warn('Failed to load config.json, using the default settings:', error)
    return { apiUrl: '', allowCustomApi: true }
  }
}

function savedApi(): string | null {
  try {
    const saved = browserStorage()?.getItem(API_STORAGE_KEY)
    return saved == null ? null : normalizeApiUrl(saved)
  } catch {
    return null
  }
}

async function connect() {
  apiConnection.state = 'connecting'
  apiConnection.error = ''
  try {
    Object.assign(apiConnection, await probeApi(apiConnection.url), { state: 'connected' })
  } catch (error) {
    Object.assign(apiConnection, NOT_CONNECTED, { state: 'unavailable', error: (error as Error).message })
  }
}

let connecting: Promise<void> = Promise.resolve()

/** Resolves once the API is connected, or turned out to be unavailable. */
export const apiSettled = () => connecting

/** Settles which API the app uses, before it starts, and begins to connect to it. */
export async function initApi() {
  const config = await loadConfig()
  defaultUrl = config.apiUrl
  const chosen = config.allowCustomApi ? savedApi() : null
  apiConnection.allowCustom = config.allowCustomApi
  apiConnection.custom = chosen !== null && chosen !== defaultUrl
  apiConnection.url = apiConnection.custom ? chosen! : defaultUrl
  api.defaults.baseURL = apiConnection.url
  connecting = connect()
}

/** Connects to the API that the user typed, if it can be used, by loading the page anew. */
export async function chooseApi(typed: string) {
  if (!apiConnection.allowCustom) throw new Error('This viewer does not allow connecting to another API')
  if (!typed.trim()) throw new Error('Enter the address of an API')
  const url = normalizeApiUrl(typed)
  if (url === defaultUrl) return returnToDefaultApi()
  await probeApi(url)
  const storage = browserStorage()
  if (!storage) throw new Error('The browser does not let this page remember an API')
  storage.setItem(API_STORAGE_KEY, url)
  window.location.reload()
}

/** Returns to the default API, by loading the page anew. */
export function returnToDefaultApi() {
  browserStorage()?.removeItem(API_STORAGE_KEY)
  window.location.reload()
}
