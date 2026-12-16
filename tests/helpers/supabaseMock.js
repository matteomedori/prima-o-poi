// Finto server Supabase in memoria, con le stesse regole del trigger SQL
// (versioni più vecchie ignorate, updated_at limitato, synced_at del server).
export const server = {
  rows: new Map(),
  files: new Map(),
  clock: Date.now(),
  uid: null,
  offline: false,
  failUpload: new Map(), // percorso -> errore da restituire
}

export const PHOTO_BUCKET = 'wish-photos'
export const isSupabaseConfigured = true
export const configError = ''

const netError = () => (server.offline ? { message: 'TypeError: Load failed' } : null)
const tick = () => new Date(++server.clock).toISOString()

export function serverUpsert(rows) {
  for (const row of rows) {
    const old = server.rows.get(row.id)
    const r = { ...row }
    const max = Date.now() + 5 * 60e3
    if (Date.parse(r.updated_at) > max) r.updated_at = new Date(max).toISOString()
    if (old) {
      if (Date.parse(r.updated_at) < Date.parse(old.updated_at)) continue
      r.user_id = old.user_id
    }
    r.synced_at = tick()
    server.rows.set(r.id, { ...old, ...r })
  }
}

class Query {
  constructor(table) {
    this.table = table
    this.filters = []
    this.rng = null
    this.up = null
  }
  select() { return this }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this }
  gt(c, v) { this.filters.push((r) => Date.parse(r[c]) > Date.parse(v)); return this }
  order() { return this }
  range(a, b) { this.rng = [a, b]; return this }
  maybeSingle() { return this }
  upsert(rows) { this.up = rows; return this }
  then(resolve, reject) { return Promise.resolve(this.exec()).then(resolve, reject) }
  exec() {
    const e = netError()
    if (e) return { data: null, error: e, status: 0 }
    if (this.table === 'profiles') return { data: { username: 'matteo', display_name: 'matteo' }, error: null, status: 200 }
    if (this.up) {
      serverUpsert(this.up)
      return { data: null, error: null, status: 201 }
    }
    let rows = [...server.rows.values()]
      .filter((r) => this.filters.every((f) => f(r)))
      .sort((a, b) => Date.parse(a.synced_at) - Date.parse(b.synced_at) || a.id.localeCompare(b.id))
    if (this.rng) rows = rows.slice(this.rng[0], this.rng[1] + 1)
    return { data: rows.map((r) => ({ ...r })), error: null, status: 200 }
  }
}

export const supabase = {
  auth: {
    getSession: async () =>
      server.offline
        ? { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Load failed' } }
        : { data: { session: { user: { id: server.uid, email: 'a@x.it' } } }, error: null },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({ error: null }),
  },
  from: (table) => new Query(table),
  rpc: async () => ({ data: true, error: null }),
  storage: {
    from: () => ({
      async upload(path, blob) {
        if (netError()) return { error: netError() }
        if (server.failUpload.has(path)) return { error: server.failUpload.get(path) }
        // come il vero Storage: legge i byte del Blob (fallisce se il Blob è illeggibile)
        server.files.set(path, new Blob([await blob.arrayBuffer()], { type: blob.type }))
        return { error: null }
      },
      async remove(paths) {
        if (netError()) return { error: netError() }
        paths.forEach((p) => server.files.delete(p))
        return { error: null }
      },
      async download(path) {
        if (netError()) return { data: null, error: netError() }
        if (!server.files.has(path)) return { data: null, error: { message: 'Object not found', statusCode: '404' } }
        return { data: server.files.get(path), error: null }
      },
    }),
  },
}
