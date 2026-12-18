// Indirizzi IP che la funzione non deve MAI contattare (protezione SSRF):
// rete privata, loopback, link-local (compreso 169.254.169.254, i metadati del
// cloud), indirizzi riservati e i loro equivalenti IPv6.
import net from 'node:net'

// [inizio, bit del prefisso]
const BLOCKED_V4 = [
  ['0.0.0.0', 8], // "questa rete"
  ['10.0.0.0', 8], // privata
  ['100.64.0.0', 10], // NAT del provider (CGNAT)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, metadati cloud
  ['172.16.0.0', 12], // privata
  ['192.0.0.0', 24], // assegnazioni IETF
  ['192.0.2.0', 24], // documentazione
  ['192.88.99.0', 24], // relay 6to4
  ['192.168.0.0', 16], // privata
  ['198.18.0.0', 15], // test di rete
  ['198.51.100.0', 24], // documentazione
  ['203.0.113.0', 24], // documentazione
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // riservati e broadcast
].map(([ip, bits]) => [v4ToInt(ip), bits])

function v4ToInt(ip) {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0)
}

function inV4Block(n, [start, bits]) {
  const size = 2 ** (32 - bits)
  return n >= start && n < start + size
}

export function isBlockedIPv4(ip) {
  if (net.isIPv4(ip) !== true) return true
  const n = v4ToInt(ip)
  return BLOCKED_V4.some((block) => inV4Block(n, block))
}

/** IPv6 in 8 gruppi da 16 bit (accetta "::", la coda IPv4 e l'indice di zona "%eth0"). */
export function parseIPv6(input) {
  let ip = String(input).replace(/^\[|\]$/g, '').split('%')[0].toLowerCase()
  if (!net.isIPv6(ip)) return null
  const v4 = ip.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) {
    const n = v4ToInt(v4[1])
    ip = ip.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`
  }
  const [head, tail] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail !== undefined && tail ? tail.split(':') : []
  const missing = 8 - h.length - t.length
  const groups = ip.includes('::') ? [...h, ...Array(missing).fill('0'), ...t] : h
  if (groups.length !== 8) return null
  return groups.map((g) => parseInt(g, 16))
}

const v4FromGroups = (a, b) => `${a >> 8}.${a & 0xff}.${b >> 8}.${b & 0xff}`

export function isBlockedIPv6(ip) {
  const h = parseIPv6(ip)
  if (!h) return true
  const zeroUpTo = (n) => h.slice(0, n).every((x) => x === 0)

  if (zeroUpTo(8)) return true // :: non specificato
  if (zeroUpTo(7) && h[7] === 1) return true // ::1 loopback
  if (zeroUpTo(5) && h[5] === 0xffff) return isBlockedIPv4(v4FromGroups(h[6], h[7])) // ::ffff:a.b.c.d
  if (zeroUpTo(6)) return true // ::a.b.c.d (IPv4-compatibile, obsoleto)
  if (h[0] === 0x64 && h[1] === 0xff9b) {
    // NAT64: 64:ff9b::/96 contiene un IPv4; 64:ff9b:1::/48 è d'uso locale
    return h.slice(2, 6).every((x) => x === 0) ? isBlockedIPv4(v4FromGroups(h[6], h[7])) : true
  }
  if (h[0] === 0x2002) return isBlockedIPv4(v4FromGroups(h[1], h[2])) // 6to4
  if (h[0] === 0x2001 && h[1] === 0x0000) return true // Teredo (tunnel)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true // documentazione
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true // 100::/64 scarto
  if ((h[0] & 0xfe00) === 0xfc00) return true // fc00::/7 locali unici (privati)
  if ((h[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true // fec0::/10 site-local (obsoleto)
  if ((h[0] & 0xff00) === 0xff00) return true // multicast
  return false
}

/** true se l'indirizzo NON va contattato. Qualunque cosa non sia un IP valido è bloccata. */
export function isBlockedAddress(ip) {
  const clean = String(ip ?? '').replace(/^\[|\]$/g, '')
  const version = net.isIP(clean.split('%')[0])
  if (version === 4) return isBlockedIPv4(clean)
  if (version === 6) return isBlockedIPv6(clean)
  return true
}

export const isPublicAddress = (ip) => !isBlockedAddress(ip)
