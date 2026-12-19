// Messaggi di errore comprensibili, in italiano.

export const NETWORK_MESSAGE =
  'Sei offline o la connessione non funziona. Riprova quando sei collegato a internet.'
export const GENERIC_MESSAGE = 'Qualcosa è andato storto. Riprova tra poco.'

export function isNetworkError(e) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (!e) return false
  if (e.name === 'AuthRetryableFetchError' || e.name === 'StorageUnknownError') return true
  if (e instanceof TypeError) return true
  // Safari: "Load failed", Chrome: "Failed to fetch"
  return /failed to fetch|load failed|networkerror|network request failed/i.test(
    `${e.message ?? ''} ${e.details ?? ''}`,
  )
}

const AUTH_MESSAGES = {
  invalid_credentials: 'Email o password non corretti.',
  user_already_exists: 'Esiste già un account con questa email. Prova ad accedere.',
  email_exists: 'Esiste già un account con questa email. Prova ad accedere.',
  weak_password: 'La password è troppo corta: usa almeno 8 caratteri.',
  same_password: 'La nuova password deve essere diversa da quella attuale.',
  email_address_invalid: 'L’indirizzo email non è valido.',
  email_not_confirmed: 'Devi prima confermare l’email: controlla la posta.',
  over_request_rate_limit: 'Troppi tentativi. Aspetta qualche minuto e riprova.',
  over_email_send_rate_limit: 'Troppi tentativi. Aspetta qualche minuto e riprova.',
  signup_disabled: 'Le registrazioni sono disattivate per questa app.',
  session_not_found: 'La sessione è scaduta: accedi di nuovo.',
  refresh_token_not_found: 'La sessione è scaduta: accedi di nuovo.',
  reauthentication_needed: 'Per sicurezza esci e accedi di nuovo, poi riprova.',
}

export function authErrorMessage(e) {
  if (isNetworkError(e)) return NETWORK_MESSAGE
  if (e?.code && AUTH_MESSAGES[e.code]) return AUTH_MESSAGES[e.code]
  const msg = e?.message ?? ''
  if (/invalid login credentials/i.test(msg)) return AUTH_MESSAGES.invalid_credentials
  if (/already registered|already exists/i.test(msg)) return AUTH_MESSAGES.user_already_exists
  if (/password should be at least|password.*short/i.test(msg)) return AUTH_MESSAGES.weak_password
  // Il trigger che crea il profilo fallisce se il nome utente è già preso o non valido
  if (/database error saving new user/i.test(msg)) return 'Nome utente già preso o non valido.'
  return GENERIC_MESSAGE
}

export function dbErrorMessage(e) {
  if (isNetworkError(e)) return NETWORK_MESSAGE
  if (e?.code === '23505') return 'Nome utente già preso.'
  if (e?.code === '23514') return 'Valore non valido.'
  if (e?.code === '42501' || e?.code === 'PGRST301') return 'Non hai i permessi per questa operazione: prova a uscire e rientrare.'
  return GENERIC_MESSAGE
}

// Amici e inviti: codici restituiti dalle funzioni SQL (vedi 002_friends.sql)
const FRIEND_MESSAGES = {
  invite_not_found: 'Questo invito non esiste. Chiedi a chi te l’ha mandato un link nuovo.',
  invite_used: 'Questo invito è già stato usato. Chiedi a chi te l’ha mandato un link nuovo.',
  invite_expired: 'Questo invito è scaduto. Chiedi a chi te l’ha mandato un link nuovo.',
  invite_own: 'Questo è un tuo invito: mandalo a un amico.',
  too_many_invites: 'Hai troppi inviti in sospeso. Riprova tra qualche giorno.',
  friendship_already_accepted: 'Siete già amici.',
  not_authenticated: 'La sessione è scaduta: esci e accedi di nuovo.',
}

export function friendErrorMessage(e) {
  if (isNetworkError(e)) return NETWORK_MESSAGE
  const key = Object.keys(FRIEND_MESSAGES).find((k) => (e?.message ?? '').includes(k))
  if (key) return FRIEND_MESSAGES[key]
  if (e?.code === '23505') return 'Tra voi c’è già una richiesta di amicizia.'
  if (e?.code === '23503') return 'Questo utente non esiste più.'
  if (e?.code === '42501' || e?.code === 'PGRST301') return 'Operazione non permessa.'
  return GENERIC_MESSAGE
}

// Prenotazioni dei regali ("Lo prendo io"): vedi 005_reservations.sql
export function isMissingFeatureError(e) {
  // funzione o tabella non ancora create sul server (migrazione non eseguita)
  return ['PGRST202', 'PGRST205', '42883', '42P01'].includes(e?.code)
}

export function reservationErrorMessage(e) {
  if (isNetworkError(e)) return NETWORK_MESSAGE
  if (isMissingFeatureError(e)) return 'Le prenotazioni non sono ancora attive: manca un aggiornamento del database.'
  if (e?.code === '23505') return 'Qualcun altro l’ha appena prenotato.'
  if (e?.code === '23514') return 'La nota è troppo lunga: al massimo 500 caratteri.'
  if (e?.code === '42501' || /row-level security/i.test(e?.message ?? '')) {
    return 'Non si può più prenotare: forse è stato appena prenotato da qualcun altro, comprato o tolto dalla lista.'
  }
  if (e?.code === 'PGRST301') return 'La sessione è scaduta: esci e accedi di nuovo.'
  return GENERIC_MESSAGE
}

// Secret Santa: codici restituiti dalle funzioni SQL (vedi 006_secret_santa.sql)
const SANTA_MESSAGES = {
  santa_not_organizer: 'Solo l’organizzatore del gruppo può farlo.',
  santa_group_archived: 'Questo gruppo è archiviato: non si può più modificare.',
  santa_already_drawn: 'L’estrazione è già stata fatta. Per cambiare qualcosa l’organizzatore deve annullarla e rifarla.',
  santa_not_enough_members: 'Servono almeno 3 partecipanti per fare l’estrazione.',
  santa_draw_impossible: 'Con queste esclusioni l’estrazione è impossibile: togline qualcuna e riprova.',
  santa_draw_too_complex: 'Le esclusioni sono troppe per trovare un abbinamento: togline qualcuna e riprova.',
  santa_not_friend: 'Puoi invitare solo i tuoi amici. Per gli altri usa “Invita con un link”.',
  santa_group_full: 'Il gruppo è pieno: al massimo 100 partecipanti.',
  santa_invite_not_found: 'Questo invito non esiste più. Chiedi all’organizzatore un link nuovo.',
  santa_invite_expired: 'Questo invito è scaduto. Chiedi all’organizzatore un link nuovo.',
  santa_already_joined: 'Partecipi già a questo gruppo.',
  santa_not_member: 'Non fai più parte di questo gruppo.',
  santa_organizer_cannot_leave: 'L’organizzatore non può uscire dal gruppo: può archiviarlo o eliminarlo.',
  santa_bad_exclusions: 'Le esclusioni non sono valide: riprova.',
  too_many_groups: 'Hai già troppi gruppi attivi: archiviane qualcuno.',
  not_authenticated: 'La sessione è scaduta: esci e accedi di nuovo.',
}

export function santaErrorMessage(e) {
  if (isNetworkError(e)) return NETWORK_MESSAGE
  if (isMissingFeatureError(e)) return 'Il Secret Santa non è ancora attivo: manca un aggiornamento del database.'
  const text = `${e?.message ?? ''} ${e?.cause?.message ?? ''}`
  const key = Object.keys(SANTA_MESSAGES).find((k) => text.includes(k))
  if (key) return SANTA_MESSAGES[key]
  if (e?.code === '23514') {
    if (/name_length/.test(text)) return 'Il nome del gruppo deve avere da 1 a 60 caratteri.'
    if (/budget/.test(text)) return 'Il budget non è valido.'
    if (/note_length|notes_length/.test(text)) return 'Il testo è troppo lungo.'
    return 'Valore non valido.'
  }
  if (e?.code === '42501' || e?.code === 'PGRST301') return 'Operazione non permessa.'
  return GENERIC_MESSAGE
}

/** Codice dell'errore Secret Santa (es. 'santa_already_drawn'), oppure ''. */
export function santaErrorCode(e) {
  const text = `${e?.message ?? ''} ${e?.cause?.message ?? ''}`
  return Object.keys(SANTA_MESSAGES).find((k) => text.includes(k)) ?? ''
}
