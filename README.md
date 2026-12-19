# Prima o poi

La tua lista dei desideri: una PWA personale costruita con Vue 3 e Vite, da installare su iPhone da Safari con "Aggiungi a schermata Home". Niente App Store. Funziona offline: i dati sono salvati sul telefono e, con un account, sincronizzati online con Supabase.

## Stack

- Vue 3 e Vue Router
- Vite
- vite-plugin-pwa per manifest e service worker (Workbox, `autoUpdate`, funziona offline)
- Supabase per account, sincronizzazione e foto online (`@supabase/supabase-js`)

## Struttura

```
public/            icone e favicon (generate da scripts/generate-icons.js)
scripts/           generate-icons.js (icona con la clessidra), build-logo-font.js (font del logotipo)
src/
  assets/          design system: variabili colore/tipografia, tema chiaro/scuro, safe area
  components/      AppLogo, PageHeader, TabBar, WishCard, WishPhoto, PriorityDot, SearchField,
                   CategoryChips, BottomSheet, ActionSheet, EmptyState, Celebration, AppIcon,
                   UserAvatar, AvatarCropper, InstallGuide, AppToast, PullToRefresh
  composables/     useWishes (dati), useAuth (account), useSync (sincronizzazione),
                   useFriends (amici), useReservations (regali prenotati), useSanta (Secret Santa),
                   useAvatar (immagine del profilo), useListFilters, useGoBack,
                   useStandalone, useScroll, useActionSheet, useToast
  lib/             client Supabase, archivi locali IndexedDB (desideri, avatar), cache foto e avatar
                   degli amici, messaggi di errore, piattaforma/installazione, badge di Netlify
  router/          rotte: /, /nuovo, /desiderio/:id, /desiderio/:id/modifica, /amici,
                   /amici/aggiungi, /amici/regali, /amici/:friendId, /amici/:friendId/desiderio/:id,
                   /invito/:code, /santa, /santa/nuovo, /santa/invito/:code, /santa/:groupId,
                   /santa/:groupId/modifica, /installa, /storico, /impostazioni
  utils/           formattazione, ridimensionamento foto, generazione id
  views/           WelcomeView, HomeView, WishFormView, WishDetailView, HistoryView, SettingsView,
                   FriendsView, AddFriendView, FriendProfileView, GiftsView, InviteView, InstallView,
                   SantaView, SantaGroupView, SantaGroupFormView, SantaInviteView
supabase/
  migrations/      001_init.sql (tabelle, RLS, Storage), 002_friends.sql (amici e inviti),
                   003_invite_preview.sql (anteprima dell'invito), 004_avatars.sql (immagine del
                   profilo), 005_reservations.sql (regali prenotati), 006_secret_santa.sql (Secret Santa):
                   da eseguire in ordine in Supabase
  maintenance/     query di sola lettura per eliminare account senza lasciare file orfani
netlify/          funzione link-preview (anteprima dei link) e i suoi moduli in netlify/lib
tests/             test dell'app (Vitest); in tests/dom quelli sul DOM (happy-dom); in tests/sql
                   quelli delle migrazioni su Postgres (PGlite)
  App.vue
  main.js
vite.config.js     configurazione Vite e PWA
netlify.toml       build, redirect SPA e header di cache per Netlify
.env.example       variabili d'ambiente richieste (copiare in .env.local)
```

## Dati e sincronizzazione

L'app è **offline-first**:

- **IndexedDB** (libreria `idb`, database `lista-desideri`) è la fonte dei dati sul dispositivo. Ogni modifica viene salvata subito qui e marcata "da sincronizzare". Le foto vengono ridimensionate (lato lungo massimo 1024 px) e compresse in JPEG.
- **Supabase** è la copia online: tabella `wishes` e foto nel bucket privato `wish-photos` (percorso `{user_id}/{wish_id}.jpg`).
- `useSync` sincronizza all'avvio, al ritorno della rete, quando l'app torna in primo piano e poco dopo ogni modifica: invia le modifiche locali, poi scarica quelle arrivate sul server dall'ultima volta, poi scarica le foto mancanti e le tiene in cache per l'uso offline.
- **Conflitti**: vince la versione con `updated_at` più recente. Lo controlla anche il server: un trigger ignora le versioni più vecchie di quella salvata. Una modifica fatta sul telefono è sempre più recente della versione da cui parte, anche se l'orologio di un altro dispositivo era avanti.
- **Eliminazioni**: non si cancella la riga ma si imposta `deleted_at`, così l'eliminazione arriva anche agli altri dispositivi.
- **Dati di prima degli account**: al primo accesso l'app chiede se caricarli nell'account. Restano sul telefono finché il server non conferma il caricamento; se rifiuti, puoi farlo più tardi da **Impostazioni → Sincronizzazione**.
- **Backup**: **Impostazioni → Esporta backup** crea un file JSON con le foto in base64; l'importazione sostituisce i desideri anche nell'account.

## Amici

- Ogni utente può vedere, **in sola lettura**, la lista dei desideri dei propri amici (solo quelli ancora da comprare).
- Ognuno ha un **nome utente** (@nome, unico, usato per la ricerca) e un **Nome** visualizzato, che gli amici vedono sopra il @nome utente. Alla registrazione il Nome è uguale al nome utente, e lo segue se il nome utente cambia, finché non lo si personalizza in **Impostazioni → Nome** (massimo 40 caratteri; se lo si lascia vuoto torna il nome utente).
- Si diventa amici con una **richiesta** (ricerca per nome utente in **Amici → Aggiungi amico**, l'altra persona la accetta) oppure con un **link d'invito** (`/invito/CODICE`, valido per una persona e per 7 giorni, condiviso con il foglio di condivisione di iOS).
- Chi apre il link d'invito senza aver fatto l'accesso (di solito in Safari, non nell'app installata) vede prima un'anteprima con il nome di chi l'ha invitato, poi crea l'account o accede e l'invito viene accettato. Se il link è scaduto o già usato lo dice chiaramente.
- Dopo l'accettazione, se la pagina non è l'app installata, spiega come installarla: Condividi → Aggiungi a schermata Home su iPhone/iPad in Safari; "apri in Safari" con il pulsante Copia link (che porta a `/installa`) negli altri browser su iPhone; il pulsante **Installa app** (o il menu ⋮) su Android; "Continua nel browser" sul computer. Nell'app installata porta direttamente al profilo dell'amico.
- Al primo accesso nell'app installata, chi ha già degli amici vede l'avviso "Hai già N amici" e arriva sulla tab Amici.
- Ogni desiderio ha l'interruttore **Visibile agli amici** (attivo di default). Quelli privati mostrano un lucchetto nella card e non sono leggibili dagli amici, foto comprese: lo garantisce la Row Level Security di Supabase, non solo l'app.
- **Immagine del profilo** (Impostazioni, in cima: "Cambia foto" da fotocamera o galleria, "Rimuovi foto"). Dopo la scelta si apre un editor di ritaglio a schermo intero con una maschera circolare: un dito sposta la foto, due dita (o lo slider, o la rotellina del mouse, o le frecce e +/− da tastiera) la ingrandiscono, e la foto copre sempre tutto il cerchio. La foto viene prima girata nel verso giusto (orientamento EXIF) e ridotta a 2048 px sul lato lungo, così anche le foto da 12 MP restano leggere. Il risultato è un quadrato 512×512 JPEG (il cerchio è solo la guida). Con una foto già impostata, "Cambia foto" propone "Scegli nuova foto", "Modifica ritaglio" (riapre l'editor sulla foto di partenza, conservata solo su questo telefono) e "Rimuovi foto". Funziona come i desideri: si vede subito, resta sul telefono (IndexedDB, come ArrayBuffer) e viene caricata alla sincronizzazione nel bucket privato `avatars`. La vedono solo l'utente, i suoi amici e chi ha una richiesta di amicizia in corso con lui; gli altri (anche nella ricerca) vedono l'iniziale. Gli avatar degli amici restano in cache per l'uso offline e si riscaricano quando cambiano.
- Le liste degli amici **non** entrano nella sincronizzazione dei propri desideri: si caricano online quando si apre la pagina (e con il gesto "trascina per aggiornare"). L'ultima versione resta in una cache (localStorage per i dati, Cache del browser per le foto) e si vede anche offline, con l'avviso "Offline, dati non aggiornati". Uscendo dall'account la cache viene cancellata.

## Regali ("Lo prendo io")

Regola fondamentale: **chi ha un desiderio non deve mai sapere se qualcuno l'ha prenotato**. Gli altri suoi amici invece lo vedono, così non lo regalano in due.

- Nel dettaglio di un desiderio di un amico:
  - se il desiderio è libero, c'è **Lo prendo io 🎁**, con una conferma che spiega chi lo vedrà;
  - se l'ho prenotato io, c'è il badge "Lo prendi tu" con **Segna come comprato** (e "Non ancora comprato"), **Annulla prenotazione** e una **nota privata** che vede solo chi prenota;
  - se l'ha prenotato un altro, c'è "Già prenotato da …", con nome e avatar se è anche mio amico, altrimenti "da un altro amico".
- Nella griglia del profilo di un amico le card prenotate hanno un piccolo 🎁: corallo se lo prendo io, bianco se l'ha preso un altro.
- **Amici → I miei regali** (`/amici/regali`):
  - mostra i desideri che ho prenotato, raggruppati per amico, con lo stato (prenotato o comprato), il totale speso e quanto resta da comprare;
  - se il proprietario compra o elimina un desiderio che avevo prenotato, il desiderio diventa "Non più disponibile" e si può rimuovere.
- **Privacy sul server** (`005_reservations.sql`):
  - la tabella `reservations` ha una prenotazione al massimo per desiderio (vincolo unico);
  - le policy escludono sempre il proprietario del desiderio: non può leggerla né contarla, nemmeno con una join o con le funzioni `list_my_reservations`, `list_friend_reservations` e `can_reserve_wish`;
  - la nota e l'id di chi prenota non si leggono dalla tabella: arrivano solo dalle funzioni, e solo a chi ne ha diritto;
  - se un'amicizia viene rimossa, le prenotazioni tra le due persone vengono cancellate.
- **Privacy nell'app**:
  - la tabella `wishes` non cambia, quindi la sincronizzazione dei propri desideri non porta nulla delle prenotazioni;
  - le schermate dei propri desideri non le caricano e non le mostrano;
  - l'ultima versione resta in localStorage per l'uso offline e viene cancellata all'uscita dall'account;
  - finché la migrazione 005 non è eseguita, tutto questo resta nascosto.

## Secret Santa

Gruppi (es. amici, parenti) in cui ognuno riceve in sorte un altro partecipante a cui fare il regalo. Regola fondamentale: **nessuno, nemmeno l'organizzatore, vede gli abbinamenti degli altri**.

- **Tab Santa** (`/santa`): i miei gruppi (emoji, nome, data, budget, stato), gli inviti in arrivo con **Partecipo** / **Rifiuta** e **Crea gruppo**. Il badge sulla tab conta gli inviti e le estrazioni appena fatte che non ho ancora aperto.
- **Gruppo** (`/santa/:groupId`):
  - mostra data con conto alla rovescia, budget, luogo, note e partecipanti con avatar e stato;
  - per l'organizzatore ci sono **Invita amici** (selezione multipla), **Invita con un link** (valido 14 giorni, per chiunque, fino all'estrazione), **Esclusioni** (coppie che non possono pescarsi), **Avvia estrazione** e, dopo, **Rifai estrazione** con conferma;
  - per cambiare partecipanti o esclusioni dopo l'estrazione, l'app chiede di annullarla.
- **Il mio abbinamento**: dopo l'estrazione compare "Fai il regalo a… 🎁". La prima volta è un pacco da aprire con un tocco. Poi si vedono la lista dei desideri di quella persona (sola lettura, con **Apri link**) e lo stato del mio regalo (Da comprare / Comprato / Consegnato) con una nota privata.
- **La mia lista**: ognuno sceglie se chi gli fa il regalo vede tutti i suoi desideri visibili agli amici o una sola categoria.
- **Uscire dopo l'estrazione** (o eliminare l'account) annulla gli abbinamenti per tutti: il gruppo torna aperto e l'organizzatore rifà l'estrazione. L'organizzatore non esce: archivia o elimina il gruppo.
- **Invito con link** (`/santa/invito/:codice`): mostra un'anteprima anche senza accesso (gruppo, organizzatore, data, budget), poi la registrazione o l'accesso e l'ingresso nel gruppo. Nel browser segue la stessa guida all'installazione degli inviti degli amici.
- **Offline**: gruppi, il mio destinatario, la sua lista, le foto e gli avatar restano in cache (localStorage e Cache del browser) e si vedono anche senza rete. All'uscita dall'account viene cancellato tutto.
- **Privacy sul server** (`006_secret_santa.sql`):
  - `santa_assignments` si legge e si modifica solo nella riga in cui si fa il regalo: la RLS nasconde le altre anche a count e join;
  - l'estrazione `draw_santa` è una funzione security definer che restituisce solo ok o un errore, mai gli abbinamenti. Usa casualità crittografica (`gen_random_uuid`) e un backtracking che rispetta le esclusioni e la regola "nessuno pesca sé stesso", in un'unica transazione, e dice chiaramente quando le esclusioni rendono l'estrazione impossibile;
  - chi fa il regalo vede i desideri del destinatario (visibili agli amici, non eliminati, non comprati, della categoria scelta), le loro foto e l'avatar, anche se non sono amici. Lo permettono policy aggiunte apposta: quelle esistenti non cambiano;
  - il gruppo si modifica solo con le funzioni, e solo dall'organizzatore. Dopo l'estrazione non si aggiungono membri né si cambiano le esclusioni, finché non la si annulla.

## Configurare Supabase

1. Crea un progetto su [supabase.com](https://supabase.com) (una regione europea, es. Frankfurt).
2. **SQL Editor → New query**: incolla tutto `supabase/migrations/001_init.sql` ed esegui con **Run**. Lo script crea:
   - `profiles` (creato in automatico alla registrazione, con il nome utente)
   - `wishes` con `user_id`, `updated_at`, `deleted_at` e gli indici
   - il bucket privato `wish-photos`
   - la Row Level Security: ognuno legge e scrive solo i propri dati e le proprie foto.

   Poi, in una nuova query, incolla ed esegui `supabase/migrations/002_friends.sql`, che aggiunge:
   - `friendships` (richieste e amicizie) e `friend_invites` (link d'invito)
   - la colonna `wishes.visible_to_friends`
   - le regole di visibilità: gli amici leggono solo i desideri visibili e non eliminati e le loro foto, mai in scrittura; chi ha solo una richiesta in attesa non vede niente
   - le funzioni `search_profiles`, `list_friendships`, `create_invite` e `accept_invite`

   Infine, in un'altra query, esegui `supabase/migrations/003_invite_preview.sql`: aggiunge `get_invite_preview`, l'unica funzione usabile senza login, che dato il codice di un invito restituisce solo nome utente e nome visualizzato di chi invita e lo stato dell'invito (valido, usato, scaduto, inesistente).

   Poi esegui `supabase/migrations/004_avatars.sql`: aggiunge l'immagine del profilo (colonne `avatar_path`, `avatar_updated_at` e `avatar_thumb` in `profiles`, bucket privato `avatars` con le sue policy, la funzione `list_friend_avatars`) e aggiorna `get_invite_preview` perché restituisca anche la miniatura dell'avatar di chi invita.

   Poi esegui `supabase/migrations/005_reservations.sql`. Aggiunge le prenotazioni dei regali: la tabella `reservations` con le sue policy, il trigger che cancella le prenotazioni quando si rimuove un'amicizia e le funzioni `can_reserve_wish`, `list_my_reservations` e `list_friend_reservations`.

   Poi esegui `supabase/migrations/006_secret_santa.sql`. Aggiunge il Secret Santa:
   - le tabelle `santa_groups`, `santa_members`, `santa_invites`, `santa_exclusions` e `santa_assignments`, con RLS e permessi espliciti;
   - l'estrazione `draw_santa` e le funzioni per l'app;
   - le policy che fanno vedere a chi fa il regalo la lista, le foto e l'avatar del destinatario.

   Finché non è eseguita, la tab Santa dice che il Secret Santa non è ancora attivo.

   Tutti gli script si possono rieseguire senza problemi, in ordine. Unica eccezione: 003 rieseguito dopo 004 dà errore (senza cambiare nulla), perché 004 ha aggiunto una colonna a `get_invite_preview`; in quel caso basta rieseguire anche 004.
3. **Authentication → Sign In / Providers → Email**: lascia attivo il provider Email e **disattiva "Confirm email"**, così dopo la registrazione si entra subito. Nella stessa pagina imposta la lunghezza minima della password a **8**.
4. **Project Settings → API Keys**: copia la chiave **publishable** (`sb_publishable_…`). L'URL del progetto è in **Project Settings → Data API** (`https://….supabase.co`).
   > Non usare mai la chiave **secret** / **service_role**: finirebbe nel codice dell'app e darebbe accesso a tutti i dati. L'app si rifiuta di partire con una chiave segreta.
5. In locale compila `.env.local` (è già escluso da git):

   ```
   VITE_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxxxxxx
   ```

   e riavvia `npm run dev`.
6. Su Netlify: **Site configuration → Environment variables → Add a variable** e aggiungi le stesse due variabili, con ambito (*Scopes*) **All scopes**, o almeno *Builds* e *Functions*: la funzione dell'anteprima dei link le usa per verificare chi la chiama. Poi **Deploys → Trigger deploy → Deploy site**: le variabili `VITE_` vengono inserite nell'app durante la build, quindi serve un nuovo deploy dopo averle aggiunte o cambiate.

## Anteprima dal link

Quando incolli un link in un nuovo desiderio, l'app compila da sola **nome, foto e prezzo**: subito dopo "Incolla link", oppure 600 ms dopo che hai smesso di scrivere.
- **Campi compilati:** riempie solo quelli vuoti, mai quello che hai scritto tu. Il prezzo si compila solo se è in euro.
- **Foto:** passa per la stessa elaborazione delle foto normali (ridimensionamento e JPEG).
- **Annulla:** dopo la compilazione compare "Dettagli presi da … · Annulla", che rimette i campi com'erano.
- **Errori:** se la pagina non si legge compare un messaggio gentile, e il salvataggio non è mai bloccato.
- **Offline:** non succede nulla.
- **Desideri esistenti:** nella modifica c'è il pulsante **Aggiorna dai dettagli del link**, che chiede conferma prima di sovrascrivere.

I dettagli arrivano dalla Netlify Function `netlify/functions/link-preview.js`, raggiungibile su `/api/link-preview` (vedi `netlify.toml`).
- **Accesso:** solo per utenti collegati. Il token di Supabase viene verificato chiedendo a Supabase chi è l'utente, con la chiave publishable: nessuna chiave segreta.
- **Limiti di richieste:** 30 pagine e 60 immagini all'ora per utente, per ogni istanza della funzione.
- **Protezioni SSRF** (`netlify/lib/safeFetch.js`, `ip.js`):
  - solo http/https sulle porte 80 e 443, niente credenziali nell'URL;
  - il DNS viene risolto e controllato a ogni passo, e la connessione usa l'indirizzo controllato;
  - sono bloccati IP privati, loopback, link-local, metadati del cloud (169.254.169.254) e i loro equivalenti IPv6;
  - al massimo 5 redirect, ognuno ricontrollato.
- **Limiti di download:** 8 secondi; per le pagine al massimo 1,5 MB di HTML (solo `text/html`); per le immagini al massimo 8 MB e solo immagini raster.
- **Estrazione** (`netlify/lib/extract.js`), in ordine:
  1. JSON-LD schema.org Product;
  2. meta Open Graph e Twitter;
  3. microdata e `<title>`.

  Il titolo perde il nome del negozio, le immagini diventano URL assoluti e i prezzi si leggono anche nel formato italiano.
- **Amazon** (`netlify/lib/amazon.js`): le pagine Amazon non hanno JSON-LD né Open Graph completi, quindi per i domini Amazon (anche `amzn.eu`, `amzn.to` e `a.co` dopo il redirect) c'è un estrattore apposito. Compila solo i campi che le fonti generiche non hanno trovato:
  - nome da `#productTitle`;
  - foto da `#landingImage` (`data-old-hires`, altrimenti la più grande in `data-a-dynamic-image`, altrimenti `src`);
  - prezzo dal riquadro del prezzo, saltando quello di listino barrato, e solo se è in euro.

  Per Amazon la funzione si presenta come Safari desktop: con lo User-Agent di un iPhone Amazon manda una pagina ridotta, senza questi elementi. Le pagine di verifica (captcha) vengono trattate come pagine non leggibili.
- **Link finale:** i link accorciati vengono seguiti, e l'URL finale perde i parametri di tracciamento (`netlify/lib/cleanUrl.js`).
- **Immagini:** la funzione fa anche da proxy, così l'app evita i problemi di CORS.
- **Log:** ogni anteprima non riuscita lascia una riga nei log della funzione su Netlify (**Logs → Functions → link-preview**), che inizia con `link-preview: non riuscito`. La riga contiene il dominio, il motivo (`code`), lo status HTTP, il content-type, i redirect seguiti e l'eventuale protezione anti-bot. Non contiene il percorso, la query, il token o l'utente.
- **Siti protetti da anti-bot:** alcuni siti dietro Cloudflare (es. ilcovodelnerd.com) rispondono 403 a qualsiasi richiesta che non arrivi da un browser vero, anche con gli header di un browser: riconoscono il client dalla connessione, non dagli header. La funzione non aggira queste protezioni: l'app mostra "Questo sito non lascia leggere le sue pagine in automatico" e i campi si compilano a mano.

In locale (`npm run dev`) la funzione non c'è: l'anteprima mostra il messaggio d'errore e il resto funziona. Per provarla in locale serve `netlify dev`.

## Eliminare un account (es. account di prova)

Le tabelle collegate a un utente hanno tutte una chiave verso `auth.users` con `ON DELETE CASCADE`: `profiles`, `wishes`, `friendships`, `friend_invites` e `reservations`. Fa eccezione `friend_invites.used_by`, che diventa `NULL`. Eliminando l'utente spariscono quindi profilo, desideri, amicizie, inviti, le sue prenotazioni e quelle degli altri sui suoi desideri. Un test in `tests/sql/cleanup.test.js` controlla che resti così anche con le migrazioni future.

I file di Storage invece **non** spariscono, e non vanno cancellati con SQL. Togliere righe da `storage.objects` lascerebbe i file veri orfani nello spazio di archiviazione, e Supabase blocca questo tipo di cancellazione. Inoltre Supabase può rifiutare di eliminare un utente che possiede ancora file. Per ogni account:

1. Esegui `supabase/maintenance/file_di_un_utente.sql` nel SQL Editor, dopo aver cambiato il nome utente. È di sola lettura e mostra cosa verrà cancellato e quali cartelle svuotare.
2. In **Storage**, nei bucket `wish-photos` e `avatars`, seleziona la cartella con l'id dell'utente ed eliminala con **Delete**.
3. Elimina l'utente da **Authentication → Users**.
4. Esegui `supabase/maintenance/controllo_orfani.sql`, anche questo di sola lettura. Ogni controllo deve dare 0; se un file è rimasto, il percorso compare tra gli esempi.

## Sviluppo in locale

```bash
npm install
npm run dev
```

Il server parte con `--host`, quindi è raggiungibile anche dall'iPhone sulla stessa rete Wi-Fi: usa l'indirizzo `Network:` mostrato nel terminale.

> In modalità `dev` il service worker è disattivato. Per provare la PWA (offline e installazione) usa la build:

```bash
npm run build
npm run preview
```

Nota: su iPhone il service worker funziona solo in HTTPS (o su `localhost`). Per provare l'installazione vera e propria conviene fare il deploy su Netlify.

### Test

```bash
npm test
```

- `tests/*.test.js`: sincronizzazione, foto e amici, con IndexedDB e Supabase simulati.
- `tests/sql/*.test.js`: le migrazioni SQL eseguite su un vero Postgres in memoria (PGlite), con ruoli, `auth.uid()` e Storage simulati come in Supabase: chi vede cosa, richieste, inviti, ricerca profili, avatar, prenotazioni (il proprietario non le vede in nessun modo), Secret Santa (nessuno vede gli abbinamenti altrui; le estrazioni casuali ripetute rispettano le esclusioni).
- `tests/dom/*.test.js`: codice e componenti che lavorano sulla pagina (spazio per il badge di Netlify, gesti dell'editor di ritaglio, "Lo prendo io" nel dettaglio), con happy-dom.

## Icone

L'icona è una clessidra bianca su sfondo corallo (#FF6B5B). È disegnata in codice in `scripts/generate-icons.js`, che crea tutti i file in `public/`:

| File | Uso |
|---|---|
| `pwa-192x192.png`, `pwa-512x512.png` | icone del manifest |
| `pwa-maskable-512x512.png` | icona "maskable" per Android: il disegno sta nel cerchio sicuro centrale |
| `apple-touch-icon.png` | icona della schermata Home di iPhone (180×180, senza trasparenza) |
| `favicon.svg`, `favicon-32x32.png` | favicon del browser |

Per rigenerarle dopo una modifica al disegno:

```bash
npm run icons
```

## Logotipo

Il nome "Prima o poi" è un logotipo (`src/components/AppLogo.vue`): l'icona in SVG inline accanto al nome in Fraunces 600, con la "o" in corsivo corallo. Compare nella Home (grande e nella barra compatta), nel login e nella pagina invito; le altre pagine usano il titolo normale.

Il font è incluso nel progetto, non viene caricato da Google Fonts. `scripts/build-logo-font.js` prende Fraunces dal pacchetto `@fontsource/fraunces` e tiene solo le lettere del nome. Il risultato sono due file woff2 di circa 2,5 kB in tutto, in `src/assets/fonts/`, con la licenza OFL. Il service worker li mette in cache, quindi funzionano anche offline. Se cambia il testo del logotipo, rigenerali con:

```bash
npm run fonts
```

## Deploy su Netlify

`netlify.toml` contiene già tutto quello che serve:

- **build**: comando `npm run build`, cartella pubblicata `dist`, Node 22
- **redirect SPA**: `/* → /index.html` con stato 200, così ricaricare `/storico` o aprire il link di un dettaglio funziona. I file che esistono davvero (asset, icone, `sw.js`) vengono serviti normalmente.
- **cache**: `sw.js`, `registerSW.js`, il manifest e `index.html` vengono sempre ricontrollati (così gli aggiornamenti arrivano); i file in `/assets/`, che hanno un hash nel nome, sono in cache per un anno come `immutable`.

**Badge "Powered by Netlify"**: sul piano gratuito Netlify aggiunge un badge fisso in basso a destra. L'app non lo nasconde né lo modifica: lo osserva (`src/lib/netlifyBadge.js`), ne misura l'ingombro e imposta la variabile CSS `--badge-offset`, usata in `--safe-bottom` al posto della safe area quando è più grande. Il badge è un iframe `#nl-badge-frame` fisso in basso a destra, più grande di quello che si vede: la parte visibile la decide il suo `clip-path`, da cui l'app legge l'ingombro reale della barra del badge. Così tab bar, pulsante +, fogli in basso e fondo delle pagine restano sopra il badge. Senza badge la variabile vale 0 e l'app torna normale.

Offline, il service worker risponde a ogni route con `index.html` dalla sua cache (`navigateFallback` in `vite.config.js`), quindi l'app si apre anche senza rete su qualsiasi pagina.

### Strada 1: repository GitHub collegato a Netlify (consigliata)

Ogni `git push` pubblica automaticamente la nuova versione.

1. Crea un repository vuoto su GitHub (es. `prima-o-poi`, anche privato).
2. Dalla cartella del progetto:

   ```bash
   git init
   git add .
   git commit -m "Prima o poi: prima versione"
   git branch -M main
   git remote add origin https://github.com/TUO-UTENTE/prima-o-poi.git
   git push -u origin main
   ```

3. Su [app.netlify.com](https://app.netlify.com): **Add new site → Import an existing project → GitHub** e scegli il repository.
4. Le impostazioni di build vengono lette da `netlify.toml`: conferma con **Deploy**.
5. (Facoltativo) In **Site configuration → Change site name** scegli un indirizzo, es. `prima-o-poi-tuonome.netlify.app`.

### Strada 2: Netlify CLI, senza repository

```bash
npm install -g netlify-cli
netlify login                 # apre il browser per autorizzare
npm run build
netlify deploy --prod         # la prima volta chiede di creare o collegare un sito
```

Per gli aggiornamenti successivi bastano `npm run build` e `netlify deploy --prod`.

## Installare su iPhone

1. Apri il link del sito (es. `https://prima-o-poi-tuonome.netlify.app`) in **Safari**. Da Chrome o da altre app l'installazione non è disponibile.
2. Tocca **Condividi** (il quadrato con la freccia verso l'alto).
3. Scorri e scegli **Aggiungi a schermata Home**, poi **Aggiungi**.
4. Apri "Prima o poi" dall'icona: parte a schermo intero e funziona anche offline.

Note:

- Gli aggiornamenti vengono scaricati in automatico (`registerType: 'autoUpdate'`). Se una modifica non compare, chiudi l'app dal multitasking e riaprila.
- Nome, icona e colori della barra di stato vengono letti da iOS solo al momento dell'installazione: se cambiano, elimina l'icona e aggiungila di nuovo. Attenzione: rimuovere l'icona può cancellare anche i dati dell'app. Prima esporta un backup da **Impostazioni → Esporta backup**, poi reimportalo nella nuova installazione.
- I dati salvati in Safari e quelli dell'app installata sono separati: aggiungi i desideri dall'app installata.
