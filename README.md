# Prima o poi

La tua lista dei desideri: una PWA personale costruita con Vue 3 e Vite, da installare su iPhone da Safari con "Aggiungi a schermata Home". Niente App Store, niente account: i dati restano sul telefono.

## Stack

- Vue 3 e Vue Router
- Vite
- vite-plugin-pwa per manifest e service worker (Workbox, `autoUpdate`, funziona offline)

## Struttura

```
public/            icone e favicon (generate da scripts/generate-icons.js)
scripts/           generate-icons.js (icona con la clessidra)
src/
  assets/          design system: variabili colore/tipografia, tema chiaro/scuro, safe area
  components/      PageHeader, TabBar, WishCard, WishPhoto, PriorityDot, SearchField,
                   CategoryChips, BottomSheet, ActionSheet, EmptyState, Celebration, AppIcon
  composables/     useWishes (dati in IndexedDB), useListFilters, useGoBack, useStandalone,
                   useScroll e useActionSheet (solo interfaccia)
  router/          rotte: /, /nuovo, /desiderio/:id, /desiderio/:id/modifica, /storico, /impostazioni
  utils/           formattazione, ridimensionamento foto, generazione id
  views/           HomeView, WishFormView, WishDetailView, HistoryView, SettingsView
  App.vue
  main.js
vite.config.js     configurazione Vite e PWA
netlify.toml       build, redirect SPA e header di cache per Netlify
```

## Dati

I desideri sono salvati in IndexedDB (database `lista-desideri`, store `wishes`) tramite la libreria `idb`. Tutto l'accesso ai dati passa da `src/composables/useWishes.js`. Prima del salvataggio le foto vengono ridimensionate (lato lungo massimo 1024 px) e compresse in JPEG.

I dati restano solo sul dispositivo: usa **Impostazioni → Esporta backup** per salvarne una copia (file JSON con le foto in base64).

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

## Deploy su Netlify

`netlify.toml` contiene già tutto quello che serve:

- **build**: comando `npm run build`, cartella pubblicata `dist`, Node 22
- **redirect SPA**: `/* → /index.html` con stato 200, così ricaricare `/storico` o aprire il link di un dettaglio funziona. I file che esistono davvero (asset, icone, `sw.js`) vengono serviti normalmente.
- **cache**: `sw.js`, `registerSW.js`, il manifest e `index.html` vengono sempre ricontrollati (così gli aggiornamenti arrivano); i file in `/assets/`, che hanno un hash nel nome, sono in cache per un anno come `immutable`.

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
