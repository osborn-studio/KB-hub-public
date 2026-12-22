import { variants, svg, companion, styles } from './animated-avatars.mjs'

export const avatarVariants = variants.map(v => ({ ...v, id: `kh-${v.id}` }))
const presets = new Map(avatarVariants.map(v => [v.id, v]))
// Picker choices represent silhouettes, not palette/expression variations.
// Keep every original preset registered so saved Bot avatars remain compatible.
const silhouetteKey = v => svg({ ...v, silhouette: true })
export const avatarChoices = avatarVariants.filter((v, index, all) =>
  all.findIndex(other => silhouetteKey(other) === silhouetteKey(v)) === index)
export function avatarChoiceId(id) {
  const preset = presets.get(id)
  return preset ? avatarChoices.find(v => silhouetteKey(v) === silhouetteKey(preset)).id : id
}
// Keep the primary color identical to Bot's color swatch; use a vivid second color.
const accents = {
  deepseek: '#00D9BC', black: '#C7F56C', brown: '#FFD14A', red: '#FFE34A',
  orange: '#35E5C5', yellow: '#FF3389', green: '#C9F83E', cyan: '#FF97D4',
  blue: '#4DE6C4', violet: '#C5F53D', magenta: '#FFDF35', gray: '#B9A0FF',
  aurora: '#A4FFB0', rose: '#FFD94A', sky: '#FFBD92', tangerine: '#35E5C5',
  cobalt: '#FF8BD5', charcoal: '#C7F56C', graphite: '#FFBD92',
}

export function registerAvatars(characters, shapes) {
  for (const v of avatarVariants) {
    characters[v.id] = { label: v.name }
    shapes[v.id] = {
      label: v.name, size: 160, eyes: [],
      body: paint => `<g fill="${paint}">${svg({ ...v, silhouette: true })}</g>`,
    }
  }
}

export function legacyAvatars(ids) {
  const preferred = { whale: 'kh-ocean', star: 'kh-star-honey', kitty: 'kh-cat-orange', moon: 'kh-cloud-lavender', acorn: 'kh-mushroom-berry' }
  return Object.fromEntries(ids.map((id, i) => [id, preferred[id] || avatarVariants[i % avatarVariants.length].id]))
}

const cache = new Map()
export function avatarMarkup(id, color, inks, maskId) {
  const preset = presets.get(id)
  if (!preset) return undefined
  const key = `${id}|${color}`
  if (!cache.has(key)) {
    const primary = /^#[0-9a-f]{6}$/i.test(color || '') ? color : inks[color]?.[0] || preset.color
    const accent = accents[color] || companion(primary)
    const art = svg({ ...preset, color: primary, accent, uid: 'kh-avatar-id' })
      .replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
      .replaceAll('kh-avatar-id', maskId)
    cache.set(key, `<g class="kh-avatar orb-${preset.motion}" data-avatar="${preset.shape}">${art}</g>`)
  }
  return cache.get(key)
}

export const avatarCss = styles + `
.kh-avatar-families{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:8px 0 12px}
.kh-avatar-families button{border:1px solid #e1eaef;border-radius:8px;padding:7px 10px;background:#f7f8f8;color:#536471;font-size:12px;cursor:pointer}
.kh-avatar-families button[aria-pressed="true"]{background:#e3ecf6;border-color:#1e9df1;color:#0f1419}
.kh-avatar-families button:focus-visible{outline:2px solid #087bbd;outline-offset:2px}
.bt-create-looks .bt-shapes,.bt-avedit .bt-shapes{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px}
.bt-create-looks .bt-shape-row,.bt-avedit .bt-shape-row{display:contents}
@media(max-width:480px){.bt-create-looks .bt-shapes,.bt-avedit .bt-shapes{grid-template-columns:repeat(4,minmax(0,1fr))}}
.bt-avedit .bt-shapes{max-height:min(280px,42dvh);overflow-y:auto;overscroll-behavior:contain}
.bt-avedit .bt-shape-row{grid-template-columns:repeat(5,minmax(0,1fr))}
.bt-mark:not([data-live]) .kh-avatar *,
body[data-bt-motion="quiet"] .kh-avatar *,
body[data-bt-effects="reduced"] .kh-avatar *,
body[data-bt-effects="off"] .kh-avatar *,
html[data-bt-effects="reduced"] .kh-avatar *,
html[data-bt-effects="off"] .kh-avatar * { animation:none!important }
`
