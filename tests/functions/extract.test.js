// Estrazione di nome, foto e prezzo da pagine di esempio; pulizia di titoli e URL.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { extractPreview, parsePriceText, cleanTitle, decodeHtml } from '../../netlify/lib/extract.js'
import { cleanUrl } from '../../netlify/lib/cleanUrl.js'

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')

describe('estrazione dalle pagine', () => {
  it('JSON-LD Product ha la precedenza su Open Graph (anche dentro @graph)', () => {
    const r = extractPreview(fixture('jsonld-product.html'), 'https://www.elettroshop.it/p/sony-xm5?utm_source=x')
    expect(r).toEqual({
      title: 'Sony WH-1000XM5 Cuffie Wireless & Noise Cancelling',
      image: 'https://www.elettroshop.it/img/sony-xm5.jpg', // relativa → assoluta, la prima dell'elenco
      price: 329.9,
      currency: 'EUR',
      siteName: 'ElettroShop',
    })
  })

  it('solo Open Graph: titolo senza negozio, immagine "//", prezzo italiano', () => {
    const r = extractPreview(fixture('opengraph-only.html'), 'https://www.designrepublic.it/tolomeo')
    expect(r).toEqual({
      title: 'Lampada Tolomeo Mini – Artemide',
      image: 'https://images.designrepublic.it/tolomeo.jpg?w=1200',
      price: 1234.56,
      currency: 'EUR',
      siteName: 'Design Republic',
    })
  })

  it('microdata: prezzo nel testo con € e &nbsp;, immagine relativa a <base>', () => {
    const r = extractPreview(fixture('microdata.html'), 'https://www.libreria.example/libro/123')
    expect(r).toEqual({
      title: 'Il nome della rosa',
      image: 'https://www.libreria.example/catalogo/copertine/nome-della-rosa.jpg',
      price: 14.25,
      currency: 'EUR',
      siteName: 'libreria.example',
    })
  })

  it('negozio inglese: Twitter card e prezzo 1,149.99 in dollari', () => {
    const r = extractPreview(fixture('english-store.html'), 'https://gadgetstore.example/kindle')
    expect(r).toMatchObject({
      title: 'Kindle Paperwhite (16 GB) - Black',
      image: 'https://gadgetstore.example/images/kindle.png',
      price: 1149.99,
      currency: 'USD',
    })
  })

  it('titolo Amazon "Amazon.it: … : Categoria", immagine da image_src, prezzo da itemprop', () => {
    const r = extractPreview(fixture('amazon-title.html'), 'https://www.amazon.it/dp/B0CHWRXH8B')
    expect(r).toMatchObject({
      title: 'Apple AirPods Pro (2ª generazione) con custodia MagSafe',
      image: 'https://m.media-amazon.example/images/I/airpods.jpg',
      price: 249,
    })
  })

  it('solo <title>, con entità e suffisso del negozio', () => {
    const r = extractPreview(fixture('title-only.html'), 'https://www.negoziomontagna.it/zaino')
    expect(r).toEqual({ title: 'Zaino da trekking 30L', image: null, price: null, currency: null, siteName: 'negoziomontagna.it' })
  })

  it('pagina senza nulla di utile', () => {
    expect(extractPreview('<html><body>Accesso negato</body></html>', 'https://x.example/')).toEqual({
      title: null, image: null, price: null, currency: null, siteName: 'x.example',
    })
  })

  it('ignora immagini con schemi non http (javascript:, data:)', () => {
    const html = `<meta property="og:image" content="javascript:alert(1)"><meta name="twitter:image" content="data:image/png;base64,AAAA"><title>Prodotto</title>`
    expect(extractPreview(html, 'https://x.example/').image).toBeNull()
  })

  it('JSON-LD non valido non blocca le altre fonti', () => {
    const html = `<script type="application/ld+json">{ rotto </script><meta property="og:title" content="Tazza | Casa Shop"><meta property="og:site_name" content="Casa Shop">`
    expect(extractPreview(html, 'https://casashop.example/').title).toBe('Tazza')
  })

  it('codifica della pagina: windows-1252 dichiarata nel meta', () => {
    const bytes = Buffer.from('<meta charset="windows-1252"><title>Caff\xe8 \x80 10</title>', 'latin1')
    expect(decodeHtml(bytes, null)).toContain('Caffè € 10')
  })
})

describe('prezzi', () => {
  it.each([
    ['1.234,56', 1234.56],
    ['1.234,56 €', 1234.56],
    ['€ 29,90', 29.9],
    ['29,9', 29.9],
    ['1,234.56', 1234.56],
    ['$1,234.56', 1234.56],
    ['1,234', 1234],
    ['1.234', 1234], // all'italiana: migliaia
    ['1.234.567,00', 1234567],
    ['EUR 15', 15],
    ['gratis', null],
    ['', null],
  ])('%s → %s', (text, expected) => {
    expect(parsePriceText(text)).toBe(expected)
  })

  it('nei valori "da macchina" un solo punto è il decimale', () => {
    expect(parsePriceText('12.990', { machine: true })).toBe(12.99)
    expect(parsePriceText('329.90', { machine: true })).toBe(329.9)
    expect(parsePriceText(49, { machine: true })).toBe(49)
  })
})

describe('titoli', () => {
  it.each([
    ['Cuffie Sony | Zalando Italia', { host: 'zalando.it' }, 'Cuffie Sony'],
    ['Cuffie Sony - Amazon.it', { host: 'amazon.it' }, 'Cuffie Sony'],
    ['Lampada - Artemide - Design Shop', { host: 'designshop.co.uk', siteName: 'Design Shop' }, 'Lampada - Artemide'],
    ['IKEA | Poltrona POÄNG', { host: 'ikea.com', siteName: 'IKEA' }, 'Poltrona POÄNG'],
    ['Apple AirPods Pro - Bianco', { host: 'apple.com', siteName: 'Apple' }, 'Apple AirPods Pro - Bianco'],
    ['Amazon.it', { host: 'amazon.it' }, ''],
  ])('%s', (title, ctx, expected) => {
    expect(cleanTitle(title, ctx)).toBe(expected)
  })
})

describe('URL finale pulito', () => {
  it.each([
    ['https://shop.example/p/1?utm_source=ig&utm_medium=social&colore=blu&fbclid=abc#recensioni', 'https://shop.example/p/1?colore=blu'],
    ['https://shop.example/p/1?ref=home&gclid=x', 'https://shop.example/p/1'],
    ['https://www.amazon.it/Sony-WH-1000XM5/dp/B09Y2MYL5C/ref=sr_1_1?keywords=sony&tag=aff-21&th=1', 'https://www.amazon.it/dp/B09Y2MYL5C'],
    ['https://www.amazon.it/gp/product/B09Y2MYL5C?psc=1', 'https://www.amazon.it/dp/B09Y2MYL5C'],
    ['https://shop.example/p/1?taglia=M', 'https://shop.example/p/1?taglia=M'],
  ])('%s', (input, expected) => {
    expect(cleanUrl(input)).toBe(expected)
  })
})
