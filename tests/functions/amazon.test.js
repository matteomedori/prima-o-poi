// Estrattore specifico per Amazon (netlify/lib/amazon.js) e suo uso nell'anteprima.
import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { extractAmazon, isAmazonHost, isAmazonCaptcha } from '../../netlify/lib/amazon.js'
import { extractPreview } from '../../netlify/lib/extract.js'
import { safeFetch } from '../../netlify/lib/safeFetch.js'
import { getPreview, pageHeadersFor } from '../../netlify/functions/link-preview.js'

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')

describe('domini Amazon', () => {
  it('riconosce negozi e link brevi', () => {
    for (const host of ['www.amazon.it', 'amazon.com', 'www.amazon.co.uk', 'amazon.com.br', 'amzn.eu', 'amzn.to', 'a.co', 'smile.amazon.de']) {
      expect(isAmazonHost(host), host).toBe(true)
    }
  })

  it('non confonde altri domini', () => {
    for (const host of ['notamazon.it', 'amazon.it.evil.example', 'amzn.eu.example', 'xa.co', 'example.com', '']) {
      expect(isAmazonHost(host), host).toBe(false)
    }
  })
})

describe('pagina prodotto Amazon', () => {
  it('nome da #productTitle, foto da data-old-hires, prezzo italiano da #corePrice_feature_div', () => {
    const r = extractPreview(fixture('amazon-product.html'), 'https://www.amazon.it/dp/B09Y2MYL5C')
    expect(r).toEqual({
      title: 'Sony WH-1000XM5 Cuffie Wireless con Noise Cancelling & Microfoni, Nero',
      image: 'https://m.media-amazon.com/images/I/61fxPWFu6aL._AC_SL1500_.jpg',
      price: 1299.99,
      currency: 'EUR',
      siteName: 'amazon.it',
    })
  })

  it('salta il prezzo da pagare vuoto e il listino barrato', () => {
    // senza #corePrice_feature_div resta il riquadro desktop: il prezzo si ricompone da intero e decimali
    const html = fixture('amazon-product.html').replace('id="corePrice_feature_div"', 'id="altro"')
    expect(extractAmazon(html)).toMatchObject({ price: 1299.99, currency: 'EUR' })
  })

  it('senza data-old-hires usa la foto più grande di data-a-dynamic-image', () => {
    const r = extractPreview(fixture('amazon-dynamic-image.html'), 'https://www.amazon.it/dp/B000000001')
    expect(r).toMatchObject({
      title: 'Tazza in ceramica "Prima o poi" 350 ml',
      image: 'https://m.media-amazon.com/images/I/41abc._AC_SX1000_.jpg',
      price: 24.9,
      currency: 'EUR',
    })
  })

  it('in mancanza d\'altro usa src', () => {
    const html = '<span id="productTitle">Libro</span><img id="landingImage" src="https://m.media-amazon.com/images/I/libro.jpg">'
    expect(extractAmazon(html).image).toBe('https://m.media-amazon.com/images/I/libro.jpg')
  })

  it('prezzo in dollari: nome e foto sì, prezzo no', () => {
    const r = extractPreview(fixture('amazon-dollars.html'), 'https://www.amazon.com/dp/B0CFPJYX7P')
    expect(r).toMatchObject({
      title: 'Kindle Paperwhite (16 GB)',
      image: 'https://m.media-amazon.com/images/I/kpw._AC_SL1500_.jpg',
      price: null,
      currency: null,
    })
  })

  it('solo per i campi mancanti: le fonti strutturate restano prioritarie', () => {
    const html =
      '<meta property="og:title" content="Nome da Open Graph"><meta property="og:image" content="https://img.example/og.jpg">' +
      fixture('amazon-product.html')
    expect(extractPreview(html, 'https://www.amazon.it/dp/B09Y2MYL5C')).toMatchObject({
      title: 'Nome da Open Graph',
      image: 'https://img.example/og.jpg',
      price: 1299.99,
    })
  })

  it('su altri domini i selettori Amazon non si usano', () => {
    const r = extractPreview(fixture('amazon-product.html'), 'https://negozio.example/p/1')
    expect(r.image).toBeNull()
    expect(r.price).toBeNull()
  })

  it('pulisce il suffisso " : Amazon.it: Categoria" del <title>', () => {
    const html = '<title>Lampada da tavolo - Bianco : Amazon.it: Casa e cucina</title>'
    expect(extractPreview(html, 'https://www.amazon.it/dp/B1').title).toBe('Lampada da tavolo - Bianco')
  })
})

describe('pagina di verifica (captcha)', () => {
  it('è riconosciuta e trattata come pagina non leggibile', () => {
    const html = fixture('amazon-captcha.html')
    expect(isAmazonCaptcha(html)).toBe(true)
    expect(extractAmazon(html).captcha).toBe(true)
    expect(extractPreview(html, 'https://www.amazon.it/dp/B09Y2MYL5C')).toEqual({
      title: null, image: null, price: null, currency: null, siteName: 'amazon.it',
    })
  })

  it('una pagina Amazon col solo titolo "Amazon.it" non è leggibile', () => {
    expect(extractPreview('<title>Amazon.it</title><body>Spiacenti</body>', 'https://www.amazon.it/dp/B1').title).toBeNull()
  })
})

describe('User-Agent per Amazon', () => {
  it('desktop per Amazon, iPhone per gli altri; italiano sempre', () => {
    const amazon = pageHeadersFor(new URL('https://www.amazon.it/dp/B1'))
    const other = pageHeadersFor(new URL('https://negozio.example/'))
    expect(amazon['User-Agent']).toMatch(/Macintosh/)
    expect(other['User-Agent']).toMatch(/iPhone/)
    expect(amazon['Accept-Language']).toMatch(/^it-IT/)
    expect(other['Accept-Language']).toMatch(/^it-IT/)
  })

  let server
  afterEach(() => server?.close())

  const start = (handler) =>
    new Promise((resolve) => {
      server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server.address().port))
    })

  it('gli header si ricalcolano a ogni redirect, con le stesse protezioni', async () => {
    const seen = []
    const port = await start((req, res) => {
      seen.push([req.url, req.headers['x-hop']])
      if (req.url === '/breve') {
        res.writeHead(302, { Location: '/prodotto' })
        return res.end()
      }
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<title>ok</title>')
    })
    const r = await safeFetch(`http://127.0.0.1:${port}/breve`, {
      accept: () => true,
      allowedPorts: [port],
      checkAddress: () => true,
      headers: (url) => ({ 'X-Hop': url.pathname }),
    })
    expect(r.status).toBe(200)
    expect(seen).toEqual([
      ['/breve', '/breve'],
      ['/prodotto', '/prodotto'],
    ])
  })

  it('getPreview: la pagina captcha diventa "nessun dettaglio" (messaggio di errore esistente)', async () => {
    const port = await start((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(fixture('amazon-captcha.html'))
    })
    // (server locale: il titolo "Amazon.it" della pagina di verifica non è un nome di prodotto)
    await expect(
      getPreview(`http://127.0.0.1:${port}/dp/B1`, { allowedPorts: [port], checkAddress: () => true }),
    ).rejects.toMatchObject({ code: 'nothing_found' })
  })
})
