/**
 * How people make their profile their own: a style for the name, a frame around the picture, and a picture that moves.
 * All of it comes from other people's programs, so it is cleaned here before it is kept or shown.
 */
const MOTION_MAX = 4 * 1024 * 1024

/** `size` evens out how large the letters look (see font-size-adjust), and `weights` is what the font can do. */
export const FONTS = {
  standard: {label: 'Standard', family: '', weights: [300, 900]},
  round: {label: 'Rund', family: 'Fredoka', weights: [300, 700], size: 0.52},
  elegant: {label: 'Elegant', family: 'Playfair Display', weights: [400, 900], size: 0.52},
  roman: {label: 'Romersk', family: 'Cinzel', weights: [400, 900], size: 0.58},
  hand: {label: 'Håndskrift', family: 'Caveat', weights: [400, 700], size: 0.42},
  brush: {label: 'Pensel', family: 'Pacifico', weights: [400, 400], size: 0.44},
  poster: {label: 'Plakat', family: 'Bebas Neue', weights: [400, 400], size: 0.76},
  gothic: {label: 'Gotisk', family: 'Pirata One', weights: [400, 400], size: 0.52},
  future: {label: 'Fremtid', family: 'Orbitron', weights: [400, 900], size: 0.52},
  code: {label: 'Kode', family: 'JetBrains Mono', weights: [100, 800], size: 0.5},
  pixel: {label: 'Pixel', family: 'Press Start 2P', weights: [400, 400], size: 0.56}
}
export const NORMAL_WEIGHT = 600

export const cleanColour = raw => (typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : '')

/** The nearest weight that a font has. */
export const weightIn = (font, weight) => {
  const [least, most] = (FONTS[font] ?? FONTS.standard).weights
  return Math.min(most, Math.max(least, Math.round(weight / 100) * 100))
}

/** {font, weight, italic, colour, colour2, frame} with only what differs from the ordinary, or null if nothing does. */
export const cleanStyle = raw => {
  if (!raw || typeof raw !== 'object') return null
  const style = {}
  if (Object.hasOwn(FONTS, raw.font) && raw.font !== 'standard') style.font = raw.font
  if (Number.isFinite(raw.weight)) {
    const weight = weightIn(style.font, raw.weight)
    if (weight !== weightIn(style.font, NORMAL_WEIGHT)) style.weight = weight
  }
  if (raw.italic === true) style.italic = true
  if (cleanColour(raw.colour)) style.colour = cleanColour(raw.colour)
  if (style.colour && cleanColour(raw.colour2)) style.colour2 = cleanColour(raw.colour2)
  if (cleanColour(raw.frame)) style.frame = cleanColour(raw.frame)
  return Object.keys(style).length ? style : null
}

/** What a moving picture is called by the one who has it. It is fetched directly from them. */
export const cleanMotion = raw =>
  typeof raw?.id === 'string' && /^[0-9a-f-]{36}$/.test(raw.id) && Number.isSafeInteger(raw.size) && raw.size > 0 && raw.size <= MOTION_MAX
    ? {id: raw.id, size: raw.size}
    : null

const parts = colour => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16))
const light = rgb => {
  const [r, g, b] = rgb.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a, b) => {
  const [dark, bright] = [light(parts(a)), light(parts(b))].sort((x, y) => x - y)
  return (bright + 0.05) / (dark + 0.05)
}
const BEHIND = '#2a2f33' // the lightest thing a name is written on, --raised

/** The same colour, made just light enough to be read on our dark background. */
export const legible = colour => {
  const rgb = parts(colour)
  for (let mix = 0; ; mix += 0.04) {
    const next = `#${rgb.map(v => Math.round(v + (255 - v) * mix).toString(16).padStart(2, '0')).join('')}`
    if (contrast(next, BEHIND) >= 4.5 || mix >= 1) return next
  }
}
