// Protezioni SSRF: indirizzi bloccati, schemi e porte, redirect, limiti di
// dimensione, tempo e tipo di contenuto. Un server locale simula i siti.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import zlib from 'node:zlib'
import { isBlockedAddress } from '../../netlify/lib/ip.js'
import { checkUrl, safeFetch, safeLookup } from '../../netlify/lib/safeFetch.js'
import { getPreview, getImage } from '../../netlify/functions/link-preview.js'

describe('indirizzi IP', () => {
  it.each([
    '10.0.0.1', '10.255.255.255', '172.16.5.4', '172.31.255.255', '192.168.1.1', '127.0.0.1', '127.1.2.3',
    '0.0.0.0', '169.254.169.254', '100.64.0.1', '192.0.2.10', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '[::1]', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12:3456::1', 'fec0::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1',
    '64:ff9b::a9fe:a9fe', '64:ff9b:1::1', '2002:c0a8:101::1', '2001:db8::1', '2001::1', '100::1',
    'localhost', 'example.com', '', '1.2.3', '999.1.1.1',
  ])('%s è bloccato', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true)
  })

  it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '2002:808:808::1', '64:ff9b::808:808'])(
    '%s è pubblico',
    (ip) => {
      expect(isBlockedAddress(ip)).toBe(false)
    },
  )
})

describe('URL ammessi', () => {
  it.each([
    ['file:///etc/passwd', 'bad_scheme'],
    ['ftp://example.com/x', 'bad_scheme'],
    ['javascript:alert(1)', 'bad_scheme'],
    ['data:text/html,<h1>x</h1>', 'bad_scheme'],
    ['gopher://example.com:70/', 'bad_scheme'],
    ['http://utente:password@example.com/', 'credentials'],
    ['http://example.com:8080/', 'bad_port'],
    ['https://example.com:22/', 'bad_port'],
    ['http://127.0.0.1/', 'blocked_address'],
    ['http://[::1]/', 'blocked_address'],
    ['http://0x7f.0.0.1/', 'blocked_address'], // forma esadecimale di 127.0.0.1
    ['http://2130706433/', 'blocked_address'], // 127.0.0.1 come numero
    ['http://169.254.169.254/latest/meta-data/', 'blocked_address'],
    ['http://[::ffff:169.254.169.254]/', 'blocked_address'],
    ['http://[fd00::1]/', 'blocked_address'],
    ['non è un url', 'invalid_url'],
  ])('%s → %s', (url, code) => {
    expect(() => checkUrl(url)).toThrow(expect.objectContaining({ code }))
  })

  it('http e https sulle porte standard vanno bene', () => {
    expect(checkUrl('https://www.amazon.it/dp/B0').href).toBe('https://www.amazon.it/dp/B0')
    expect(checkUrl('http://example.com:80/x').href).toBe('http://example.com/x')
  })

  it('un nome che si risolve in loopback è bloccato dal DNS', async () => {
    const err = await new Promise((resolve) => safeLookup()('localhost', {}, resolve))
    expect(err?.code).toBe('blocked_address')
    await expect(safeFetch('http://localhost/')).rejects.toMatchObject({ code: 'blocked_address' })
  })
})

describe('richieste verso un server di prova', () => {
  let server, port, base
  // Solo per i test: il server locale (127.0.0.1) è ammesso, tutto il resto è come in produzione
  const opts = () => ({ allowedPorts: [80, 443, port], checkAddress: (ip) => ip === '127.0.0.1' })

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const go = (status, location) => res.writeHead(status, { Location: location }).end()
      switch (req.url) {
        case '/page':
          return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
            `<title>Tazza | Prova</title><meta property="og:site_name" content="Prova"><meta property="og:image" content="/img/tazza.jpg"><meta property="product:price:amount" content="9,90"><p>UA:${req.headers['user-agent']}|AL:${req.headers['accept-language']}</p>`,
          )
        case '/short':
          return go(301, '/hop1')
        case '/hop1':
          return go(302, `${base}/page?utm_source=newsletter&fbclid=x&colore=blu`)
        case '/page?utm_source=newsletter&fbclid=x&colore=blu':
          return res.writeHead(302, { Location: '/page' }).end()
        case '/to-private':
          return go(302, 'http://10.0.0.1/admin')
        case '/to-metadata':
          return go(302, 'http://169.254.169.254/latest/meta-data/')
        case '/to-ipv6':
          return go(302, `http://[::1]:${port}/page`)
        case '/to-mapped':
          return go(302, `http://[::ffff:127.0.0.2]:${port}/page`)
        case '/to-file':
          return go(302, 'file:///etc/passwd')
        case '/to-port':
          return go(302, 'http://example.com:6379/')
        case '/loop':
          return go(302, '/loop')
        case '/json':
          return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
        case '/big':
          return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Grande</title>' + 'x'.repeat(3_000_000))
        case '/gzip':
          return res
            .writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' })
            .end(zlib.gzipSync('<title>Compresso | Prova</title><meta property="og:site_name" content="Prova">'))
        case '/bomb':
          return res
            .writeHead(200, { 'Content-Type': 'image/png', 'Content-Encoding': 'gzip' })
            .end(zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024)))
        case '/img/tazza.jpg':
          return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(Buffer.from('JPEGDATA'))
        case '/img/svg':
          return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg/>')
        case '/img/huge':
          return res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': 9 * 1024 * 1024 }).end()
        case '/slow':
          res.writeHead(200, { 'Content-Type': 'text/html' })
          return res.write('<title>') // non finisce mai
        case '/forbidden':
          return res.writeHead(403, { 'Content-Type': 'text/html' }).end('captcha')
        default:
          return res.writeHead(404).end()
      }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = server.address().port
    base = `http://127.0.0.1:${port}`
  })

  afterAll(() => {
    server.closeAllConnections?.()
    server.close()
  })

  it('anteprima completa: segue i link accorciati e restituisce l’URL finale pulito', async () => {
    const r = await getPreview(`${base}/short`, opts())
    expect(r).toEqual({
      title: 'Tazza',
      image: `${base}/img/tazza.jpg`,
      price: 9.9,
      currency: null,
      siteName: 'Prova',
      finalUrl: `${base}/page`,
    })
  })

  it('si presenta come un browser, in italiano', async () => {
    const page = await safeFetch(`${base}/page`, {
      ...opts(),
      headers: { 'User-Agent': 'Mozilla/5.0 Test', 'Accept-Language': 'it-IT' },
    })
    expect(page.body.toString()).toContain('UA:Mozilla/5.0 Test|AL:it-IT')
  })

  it.each([
    ['/to-private', 'blocked_address'],
    ['/to-metadata', 'blocked_address'],
    ['/to-ipv6', 'blocked_address'],
    ['/to-mapped', 'blocked_address'],
    ['/to-file', 'bad_scheme'],
    ['/to-port', 'bad_port'],
    ['/loop', 'too_many_redirects'],
  ])('redirect %s → %s', async (path, code) => {
    await expect(safeFetch(`${base}${path}`, opts())).rejects.toMatchObject({ code })
  })

  it('al massimo 5 redirect', async () => {
    await expect(safeFetch(`${base}/short`, { ...opts(), maxRedirects: 1 })).rejects.toMatchObject({ code: 'too_many_redirects' })
  })

  it('solo pagine HTML', async () => {
    await expect(getPreview(`${base}/json`, opts())).rejects.toMatchObject({ code: 'bad_content_type' })
  })

  it('HTML troppo grande: si legge solo il primo 1,5 MB', async () => {
    const page = await safeFetch(`${base}/big`, { ...opts(), maxBytes: 1_500_000, truncate: true })
    expect(page.body.length).toBe(1_500_000)
    expect((await getPreview(`${base}/big`, opts())).title).toBe('Grande')
  })

  it('pagine compresse (gzip)', async () => {
    expect((await getPreview(`${base}/gzip`, opts())).title).toBe('Compresso')
  })

  it('tempo massimo', async () => {
    await expect(safeFetch(`${base}/slow`, { ...opts(), timeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' })
  })

  it('pagina bloccata dal sito (403)', async () => {
    await expect(getPreview(`${base}/forbidden`, opts())).rejects.toMatchObject({ code: 'http_error' })
  })

  it('proxy immagini: solo immagini, al massimo 8 MB anche dopo la decompressione', async () => {
    const img = await getImage(`${base}/img/tazza.jpg`, opts())
    expect(img.contentType).toBe('image/jpeg')
    expect(img.body.toString()).toBe('JPEGDATA')
    await expect(getImage(`${base}/page`, opts())).rejects.toMatchObject({ code: 'bad_content_type' })
    await expect(getImage(`${base}/img/svg`, opts())).rejects.toMatchObject({ code: 'bad_content_type' })
    await expect(getImage(`${base}/img/huge`, opts())).rejects.toMatchObject({ code: 'too_large' })
    await expect(getImage(`${base}/bomb`, opts())).rejects.toMatchObject({ code: 'too_large' })
  })

  it('proxy immagini: stesse protezioni SSRF', async () => {
    await expect(getImage('http://169.254.169.254/latest/meta-data/')).rejects.toMatchObject({ code: 'blocked_address' })
    await expect(getImage(`${base}/to-private`, opts())).rejects.toMatchObject({ code: 'blocked_address' })
  })
})
