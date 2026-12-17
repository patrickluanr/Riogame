// Serialised shop row from lojas.bin: world position, display name, OSM kind.
export type Shop = [x: number, z: number, name: string, kind: string]
export function branding([, , name, kind]: Shop): [background: number, foreground: number] {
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

// Row-major slots in the two generated interior sheets. Neighbouring retail
// categories share a layout where the visible fixtures are similar.
const rooms: Record<string, number> = {
  bakery: 0,
  pharmacy: 1,
  pub: 2,
  bar: 2,
  books: 3,
  cafe: 5,
  fast_food: 6,
  supermarket: 7,
  convenience: 7,
  florist: 8,
  kiosk: 9,
  greengrocer: 10,
  ice_cream: 12,
  clothes: 13,
  restaurant: 14,
  hairdresser: 15,
  bank: 16,
  bicycle: 17,
  hardware: 18,
  beauty: 19,
  pet: 20,
  shoes: 21,
  furniture: 22,
  optician: 23,
  mobile_phone: 24,
  electronics: 24,
  laundry: 25,
  jewelry: 26,
  sports: 27,
  cosmetics: 28,
  mall: 29,
  department_store: 29,
  variety_store: 7,
  butcher: 30,
  beverages: 31,
}
export function interior(shop: Shop | undefined, category: number) {
  if (!shop) return category
  const [, , name, kind] = shop
  if (['fast_food', 'restaurant', 'cafe', 'kiosk'].includes(kind)) {
    if (/pizza|pizzaria/i.test(name)) return 11
    if (/aça[ií]|suco|vitamina/i.test(name)) return 4
    if (/sorvete|gelato/i.test(name)) return 12
    if (/coco\b/i.test(name)) return 9
  }
  return rooms[kind] ?? category
}
