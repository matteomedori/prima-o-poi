// Client della Netlify Function /api/link-preview (vedi netlify/functions/link-preview.js).
import { supabase } from './supabase'

export const PREVIEW_ENDPOINT = '/api/link-preview'

export class PreviewError extends Error {
  constructor(code, status = 0) {
    super(code)
    this.name = 'PreviewError'
    this.code = code
    this.status = status
  }
}

async function accessToken() {
  if (!supabase) throw new PreviewError('not_configured')
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) throw new PreviewError('unauthorized', 401)
  return token
}

async function call(body, { signal } = {}) {
  const token = await accessToken()
  let res
  try {
    res = await fetch(PREVIEW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if (e?.name === 'AbortError') throw e
    throw new PreviewError('network')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new PreviewError(data?.error ?? 'unreadable', res.status)
  }
  return res
}

/** { title, image, price, currency, siteName, finalUrl } della pagina. */
export async function fetchLinkPreview(url, options) {
  const res = await call({ url }, options)
  const data = await res.json().catch(() => null)
  if (!data || typeof data !== 'object') throw new PreviewError('unreadable')
  return data
}

/** L'immagine trovata nella pagina, scaricata dalla funzione (niente problemi di CORS). */
export async function fetchPreviewImage(url, options) {
  const res = await call({ image: url }, options)
  const blob = await res.blob()
  if (!blob.size || !/^image\//.test(blob.type)) throw new PreviewError('bad_image')
  return blob
}
