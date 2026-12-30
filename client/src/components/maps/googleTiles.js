/**
 * Google Map Tiles API (2D roadmap, satellite and terrain tiles) for Leaflet — official endpoints only:
 *   POST https://tile.googleapis.com/v1/createSession?key=KEY
 *   GET  https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=SESSION&key=KEY
 *   GET  https://tile.googleapis.com/tile/v1/viewport?session=&key=&zoom=&north=&south=&east=&west=   (attribution)
 * Session tokens are reused until shortly before `expiry` and renewed automatically. Tiles themselves are never
 * stored by EasyFIX; the browser follows Google's Cache-Control headers.
 */
const KEY = () => import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''

const BASE = 'https://tile.googleapis.com'
const RENEW_MARGIN_MS = 30 * 60 * 1000
const sessions = new Map() // language:view -> {session, expiresAt}
// Map views offered by the Map Tiles API 2D tiles. Satellite can carry Google's road/label overlay.
export const VIEWS = {
  roadmap: { mapType: 'roadmap' },
  satellite: { mapType: 'satellite' },
  hybrid: { mapType: 'satellite', layerTypes: ['layerRoadmap'] },
  terrain: { mapType: 'terrain', layerTypes: ['layerRoadmap'] },
}
const cacheKey = (lang, view) => (view && view !== 'roadmap' ? `${lang}:${view}` : lang)
const inflight = new Map()

export class TileSessionError extends Error {
  constructor(message, code) { super(message); this.code = code }
}

function storageKey(lang) { return `easyfix.gmt.${lang}` }

function readStored(lang) {
  try {
    const s = JSON.parse(sessionStorage.getItem(storageKey(lang)) || 'null')
    return s && s.session && s.expiresAt - Date.now() > RENEW_MARGIN_MS ? s : null
  } catch { return null }
}

async function createSession(lang, view = 'roadmap') {
  let r
  try {
    r = await fetch(`${BASE}/v1/createSession?key=${encodeURIComponent(KEY())}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(VIEWS[view] || VIEWS.roadmap), language: lang === 'te' ? 'te-IN' : 'en-IN', region: 'IN', scale: 'scaleFactor2x', highDpi: true }),
    })
  } catch {
    throw new TileSessionError('Could not reach Google Maps. Check your internet connection.', 'network')
  }
  if (!r.ok) {
    let msg = ''
    try { msg = (await r.json())?.error?.message || '' } catch { /* ignore */ }
    if (r.status === 403 || r.status === 401 || r.status === 400) {
      throw new TileSessionError('Google rejected the map key. Check that the key is valid, the Map Tiles API is enabled and this site is allowed.', 'key_rejected')
    }
    if (r.status === 429) throw new TileSessionError('Google Maps usage limit reached. Try again later.', 'quota')
    throw new TileSessionError(msg || 'Google Maps could not start a map session.', 'provider')
  }
  const d = await r.json()
  const s = { session: d.session, expiresAt: Number(d.expiry) * 1000, tileWidth: d.tileWidth }
  try { sessionStorage.setItem(storageKey(cacheKey(lang, view)), JSON.stringify(s)) } catch { /* private mode */ }
  return s
}

/** Returns a valid session for the language, creating or renewing it when needed. */
export async function getTileSession(lang = 'en', { force = false, view = 'roadmap' } = {}) {
  const k = cacheKey(lang, view)
  if (!force) {
    const mem = sessions.get(k)
    if (mem && mem.expiresAt - Date.now() > RENEW_MARGIN_MS) return mem
    const stored = readStored(k)
    if (stored) { sessions.set(k, stored); return stored }
  }
  if (inflight.has(k)) return inflight.get(k)
  const p = createSession(lang, view).then((s) => { sessions.set(k, s); return s }).finally(() => inflight.delete(k))
  inflight.set(k, p)
  return p
}

export function invalidateTileSession(lang = 'en', view = 'roadmap') {
  const k = cacheKey(lang, view)
  sessions.delete(k)
  try { sessionStorage.removeItem(storageKey(k)) } catch { /* ignore */ }
}

export function tileUrl(session) {
  return `${BASE}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(KEY())}`
}

/** Attribution text Google requires for the visible viewport. */
export async function viewportCopyright(session, zoom, b) {
  const q = new URLSearchParams({ session, key: KEY(), zoom: String(Math.round(zoom)),
    north: String(Math.min(89.9, b.getNorth())), south: String(Math.max(-89.9, b.getSouth())),
    east: String(Math.max(-179.9, Math.min(179.9, b.getEast()))), west: String(Math.max(-179.9, Math.min(179.9, b.getWest()))) })
  const r = await fetch(`${BASE}/tile/v1/viewport?${q}`)
  if (!r.ok) throw new TileSessionError('viewport', r.status === 403 ? 'key_rejected' : 'provider')
  const d = await r.json()
  return d.copyright || ''
}
