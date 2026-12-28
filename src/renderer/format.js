const URLS = /https?:\/\/[^\s<>"]+/i
const RULES = [
  // [kind, pattern]. The first that fits at a place wins. The text is always the first group.
  ['code', /`([^`\n]+)`/],
  ['link', URLS],
  ['spoiler', /\|\|(?=\S)([\s\S]+?\S|\S)\|\|/],
  ['bold', /\*\*(?=\S)([\s\S]+?\S|\S)\*\*(?!\*)/],
  ['strike', /~~(?=\S)([\s\S]+?\S|\S)~~/],
  ['italic', /(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])/],
  ['italic', /(?<![\w_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\w_])/]
]

/** An address without the signs that belong to the sentence around it. A closing bracket stays if it was opened inside. */
const trimUrl = url => {
  for (;;) {
    const extra = url.endsWith(')') ? url.split(')').length > url.split('(').length : /[.,;:!?*_~|]$/.test(url)
    if (!extra) return url
    url = url.slice(0, -1)
  }
}
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const mentionPattern = names => {
  const known = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length).map(escaped)
  return known.length ? new RegExp(`(?<![\\p{L}\\d_])@(${known.join('|')})(?![\\p{L}\\d_])`, 'iu') : null
}

const inline = (text, mention) => {
  const rules = mention ? [...RULES, ['mention', mention]] : RULES
  const out = []
  while (text) {
    let best = null
    for (const [kind, pattern] of rules) {
      const found = pattern.exec(text)
      if (found && (!best || found.index < best.found.index)) best = {kind, found}
    }
    if (!best) {
      out.push(text)
      break
    }
    const {kind, found} = best
    let length = found[0].length
    if (found.index) out.push(text.slice(0, found.index))
    if (kind === 'link') {
      const url = trimUrl(found[0])
      length = url.length
      out.push(URL.canParse(url) ? {kind, text: url} : url)
    } else if (kind === 'code' || kind === 'mention') out.push({kind, text: found[1]})
    else out.push({kind, parts: inline(found[1], mention)})
    text = text.slice(found.index + length)
  }
  return out
}

/**
 * Splits a message into parts: plain strings, and {kind, text} or {kind, parts}. Kinds are 'bold', 'italic', 'strike',
 * 'spoiler', 'code', 'block', 'quote', 'link' and 'mention' (of one of `names`).
 */
export const parseText = (text, names = []) => {
  const mention = mentionPattern(names)
  const out = []
  const add = part => {
    if (part) out.push(...inline(part, mention))
  }
  let from = 0
  const lines = part => {
    // Quoted lines belong together. The line break after a quote goes with it.
    for (const piece of part.split(/((?:^> ?.*(?:\n|$))+)/m)) {
      if (/^> ?/.test(piece)) out.push({kind: 'quote', parts: inline(piece.replace(/\n$/, '').replace(/^> ?/gm, ''), mention)})
      else add(piece)
    }
  }
  for (const m of text.matchAll(/```(?:[\w+-]*\n)?([\s\S]+?)\n?```\n?/g)) {
    lines(text.slice(from, m.index))
    out.push({kind: 'block', text: m[1]})
    from = m.index + m[0].length
  }
  lines(text.slice(from))
  return out
}

/** Only a few emojis and nothing else, which are shown large. */
export const isOnlyEmoji = text => /^(?:\s*\p{RGI_Emoji}){1,6}\s*$/v.test(text)

/** The message without its signs, for notifications and the list of chats. */
export const plainText = text => {
  const flat = parts => parts.map(p => (typeof p === 'string' ? p : p.kind === 'spoiler' ? '▇▇▇' : p.kind === 'quote' || p.kind === 'block' ? `${p.text ?? flat(p.parts)}\n` : p.kind === 'mention' ? `@${p.text}` : (p.text ?? flat(p.parts)))).join('')
  return flat(parseText(text)).trim()
}
