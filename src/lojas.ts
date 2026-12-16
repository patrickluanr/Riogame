export type Shop = [number, number, string, string]
export function branding([, , name, kind]: Shop): [number, number] {
  const n = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (/banco do brasil/.test(n)) return [0xffdb00, 0x1346a3]
  if (/itau/.test(n)) return [0xf46500, 0xffffff]
  if (/droga raia|pacheco|bradesco|santander|americanas|habib|bobs|havaianas|casa & video|spoleto/.test(n))
    return [0xc81928, 0xffffff]
  if (/drogasmil|caixa economica|^caixa$/.test(n)) return [0x0066a4, 0xfffafa]
  if (/zona sul|hortifruti|^br$|petrobras|boticario/.test(n)) return [0x006544, 0xfffaf0]
  if (/mcdonald|burger king/.test(n)) return [0x981a18, 0xffcb20]
  if (/pao de acucar/.test(n)) return [0x44752c, 0xffffff]
  if (/drogaria sao paulo|venancio/.test(n)) return [0x193e71, 0xffffff]
  if (kind === 'pharmacy') return [0xa9202b, 0xffffff]
  if (kind === 'bank') return [0x204d83, 0xffffff]
  if (kind === 'beauty' || kind === 'clothes' || kind === 'jewelry') return [0x302728, 0xf4e2c9]
  if (kind === 'cafe' || kind === 'bakery') return [0x6d3925, 0xffeac3]
  return [[0x0a5757, 0xb33b21, 0x23354c, 0x433129, 0x226046, 0x3b2e45][name.charCodeAt(0) % 6], 0xfff8e9]
}
