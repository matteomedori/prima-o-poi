// Finto server Supabase in memoria, con le stesse regole del trigger SQL
// (versioni più vecchie ignorate, updated_at limitato, synced_at del server).
export const server = {
  rows: new Map(),
  files: new Map(),
  clock: Date.now(),
  uid: null,
  offline: false,
  failUpload: new Map(), // percorso -> errore da restituire
  friendships: new Map(), // id -> { id, requester_id, addressee_id, status }
  rpc: {}, // nome funzione -> (params) => { data, error }
  calls: [], // registro delle chiamate (tabella/funzione)
  profiles: new Map(), // id -> campi del profilo oltre a username/display_name (es. avatar)
  noAvatarColumns: false, // simula la migrazione 004 non ancora eseguita
  reservations: new Map(), // wish_id -> { wish_id, wish_owner_id, reserved_by, status, note }
  canReserve: () => true, // (wishId) => false simula la policy che rifiuta
  santaAssignments: [], // { group_id, giver_id, receiver_id, gift_status, gift_note }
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
    this.ins = null
    this.patch = null
    this.del = false
  }
  select(cols) { this.cols = cols ?? ''; return this }
  eq(c, v) { this.filters.push((r) => r[c] === v); this.eqs = { ...this.eqs, [c]: v }; return this }
  single() { return this }
  is(c, v) { this.filters.push((r) => (r[c] ?? null) === v); return this }
  insert(rows) { this.ins = Array.isArray(rows) ? rows : [rows]; return this }
  update(patch) { this.patch = patch; return this }
  delete() { this.del = true; return this }
  gt(c, v) { this.filters.push((r) => Date.parse(r[c]) > Date.parse(v)); return this }
  order() { return this }
  range(a, b) { this.rng = [a, b]; return this }
  maybeSingle() { return this }
  upsert(rows) { this.up = rows; return this }
  then(resolve, reject) { return Promise.resolve(this.exec()).then(resolve, reject) }
  exec() {
    const e = netError()
    if (e) return { data: null, error: e, status: 0 }
    if (this.table === 'profiles') return this.execProfiles()
    server.calls.push({ table: this.table, op: this.ins ? 'insert' : this.patch ? 'update' : this.del ? 'delete' : this.up ? 'upsert' : 'select' })
    if (this.table === 'friendships') return this.execFriendships()
    if (this.table === 'reservations') return this.execReservations()
    if (this.table === 'santa_assignments') return this.execSantaAssignments()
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
  // Profili: si legge e si aggiorna solo il proprio (come la RLS)
  execProfiles() {
    const id = this.eqs?.id ?? server.uid
    const row = () => ({ id, username: 'matteo', display_name: 'matteo', ...server.profiles.get(id) })
    const touchesAvatar = /avatar/.test(this.cols ?? '') || Object.keys(this.patch ?? {}).some((k) => k.startsWith('avatar'))
    if (server.noAvatarColumns && touchesAvatar) {
      return { data: null, error: { code: '42703', message: 'column profiles.avatar_path does not exist' }, status: 400 }
    }
    if (this.patch) {
      server.calls.push({ table: 'profiles', op: 'update', patch: this.patch })
      if (id !== server.uid) return { data: null, error: null, status: 204 }
      server.profiles.set(id, { ...server.profiles.get(id), ...this.patch })
      return { data: row(), error: null, status: 200 }
    }
    return { data: row(), error: null, status: 200 }
  }
  // Regole essenziali delle policy di 005 (quelle vere sono verificate dai test SQL)
  execReservations() {
    const own = [...server.reservations.values()].filter((r) => r.reserved_by === server.uid)
    const matching = own.filter((r) => this.filters.every((f) => f(r)))
    if (this.ins) {
      for (const row of this.ins) {
        if (server.reservations.has(row.wish_id)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reservations_one_per_wish"' }, status: 409 }
        }
        if (!server.canReserve(row.wish_id)) {
          return { data: null, error: { code: '42501', message: 'new row violates row-level security policy for table "reservations"' }, status: 403 }
        }
        server.reservations.set(row.wish_id, { wish_owner_id: null, status: 'reserved', note: null, ...row, reserved_by: server.uid })
      }
      return { data: null, error: null, status: 201 }
    }
    if (this.patch) {
      matching.forEach((r) => Object.assign(r, this.patch))
      return { data: matching.map((r) => ({ wish_id: r.wish_id })), error: null, status: 200 }
    }
    if (this.del) {
      matching.forEach((r) => server.reservations.delete(r.wish_id))
      return { data: null, error: null, status: 204 }
    }
    return { data: matching.map(({ note, reserved_by, ...r }) => r), error: null, status: 200 }
  }
  // Policy di 006: ognuno legge e modifica solo la riga in cui fa il regalo
  execSantaAssignments() {
    const own = server.santaAssignments.filter((a) => a.giver_id === server.uid && this.filters.every((f) => f(a)))
    if (this.patch) {
      own.forEach((a) => Object.assign(a, this.patch))
      return { data: own.map((a) => ({ group_id: a.group_id })), error: null, status: 200 }
    }
    return { data: own.map((a) => ({ ...a })), error: null, status: 200 }
  }
  // Regole essenziali delle policy di 002 (quelle vere sono verificate dai test SQL)
  execFriendships() {
    const mine = [...server.friendships.values()].filter((f) => [f.requester_id, f.addressee_id].includes(server.uid))
    const matching = mine.filter((r) => this.filters.every((f) => f(r)))
    if (this.ins) {
      for (const row of this.ins) {
        const pair = [server.uid, row.addressee_id].sort().join()
        if ([...server.friendships.values()].some((f) => [f.requester_id, f.addressee_id].sort().join() === pair)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' }, status: 409 }
        }
        const id = crypto.randomUUID()
        server.friendships.set(id, { id, requester_id: server.uid, addressee_id: row.addressee_id, status: 'pending' })
      }
      return { data: null, error: null, status: 201 }
    }
    if (this.patch) {
      const ok = matching.filter((f) => f.addressee_id === server.uid && f.status === 'pending')
      ok.forEach((f) => Object.assign(f, this.patch))
      return { data: ok.map((f) => ({ id: f.id })), error: null, status: 200 }
    }
    if (this.del) {
      matching.forEach((f) => server.friendships.delete(f.id))
      return { data: null, error: null, status: 204 }
    }
    return { data: matching, error: null, status: 200 }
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
    // Registrazione: crea subito la sessione (conferma email disattivata) e il profilo come il trigger SQL
    signUp: async ({ email, options }) => {
      server.calls.push({ auth: 'signUp', email, data: options?.data })
      const meta = options?.data ?? {}
      server.profiles.set(server.uid, { username: meta.username, display_name: meta.display_name || meta.username })
      return { data: { user: { id: server.uid, email }, session: { access_token: 't' } }, error: null }
    },
  },
  from: (table) => new Query(table),
  rpc: async (name, params) => {
    server.calls.push({ rpc: name, params })
    const e = netError()
    if (e) return { data: null, error: e, status: 0 }
    const handler = server.rpc[name]
    return handler ? { error: null, status: 200, ...handler(params) } : { data: true, error: null, status: 200 }
  },
  storage: {
    from: (bucket) => ({
      async upload(path, blob) {
        server.calls.push({ bucket, op: 'upload', path })
        if (netError()) return { error: netError() }
        if (server.failUpload.has(path)) return { error: server.failUpload.get(path) }
        // come il vero Storage: legge i byte del Blob (fallisce se il Blob è illeggibile)
        server.files.set(path, new Blob([await blob.arrayBuffer()], { type: blob.type }))
        return { error: null }
      },
      async remove(paths) {
        server.calls.push({ bucket, op: 'remove', paths })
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
