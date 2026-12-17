// Genera i font del logotipo "Prima o poi" (Fraunces, licenza SIL OFL 1.1) ridotti ai
// soli caratteri del nome: pochi KB, serviti dal sito stesso e messi in cache dal
// service worker (funzionano offline, niente Google Fonts).
//
//   npm run fonts
//
// Fonte: @fontsource/fraunces (devDependency). Uscita: src/assets/fonts/.
// Va rieseguito solo se cambia il testo del logotipo (vedi LOGO_TEXT).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import subsetFont from 'subset-font'

const LOGO_TEXT = 'Prima o poi'
const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url))
const source = (name) => root(`node_modules/@fontsource/fraunces/files/${name}`)
const outDir = root('src/assets/fonts')

const FONTS = [
  // tondo: tutto il nome (la "o" compresa, come riserva)
  { from: 'fraunces-latin-600-normal.woff2', to: 'fraunces-logo-600.woff2', text: LOGO_TEXT },
  // corsivo: solo la "o" centrale
  { from: 'fraunces-latin-600-italic.woff2', to: 'fraunces-logo-600-italic.woff2', text: 'o' },
]

mkdirSync(outDir, { recursive: true })
for (const { from, to, text } of FONTS) {
  const input = readFileSync(source(from))
  const output = await subsetFont(input, text, { targetFormat: 'woff2' })
  writeFileSync(`${outDir}/${to}`, output)
  console.log(`${to}: ${input.length} → ${output.length} byte (${[...new Set(text)].join('')})`)
}
// La licenza OFL va distribuita insieme al font
copyFileSync(root('node_modules/@fontsource/fraunces/LICENSE'), `${outDir}/OFL-Fraunces.txt`)
