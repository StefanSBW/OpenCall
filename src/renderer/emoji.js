import {$, make} from './ui.js'

const GROUPS = [[0, '😀', 'Smileys'], [1, '👋', 'Mennesker'], [3, '🐵', 'Dyr og natur'], [4, '🍕', 'Mad og drikke'], [6, '⚽', 'Aktiviteter'], [5, '🚗', 'Rejser og steder'], [7, '💡', 'Ting'], [8, '❤️', 'Symboler']]
const FIRST = ['👍', '😂', '❤️', '😮', '😢', '🎉']
const KEEP = 24

const recent = () => {
  try {
    const list = JSON.parse(localStorage.getItem('emojis') ?? '[]')
    return Array.isArray(list) ? list.filter(e => typeof e === 'string') : []
  } catch {
    return []
  }
}
export const usedEmoji = emoji => localStorage.setItem('emojis', JSON.stringify([emoji, ...recent().filter(e => e !== emoji)].slice(0, KEEP)))
/** The ones that are offered first when reacting. A group's own comes before the others. */
export const quickEmojis = own => [...new Set([...(own ? [own] : []), ...recent().slice(0, 3), ...FIRST])].slice(0, 6)

let all = null
let picked = null
const panel = $('emojis')
const search = $('emoji-search')
const grid = $('emoji-grid')

const button = (emoji, label) => {
  const b = Object.assign(make('button', '', emoji), {type: 'button', title: label ?? ''})
  b.dataset.emoji = emoji
  return b
}
const section = (title, list) => {
  const part = make('section')
  const row = make('div')
  row.append(...list.map(([emoji, words]) => button(emoji, words)))
  part.append(make('h3', '', title), row)
  return part
}
const draw = () => {
  const wanted = search.value.toLocaleLowerCase('da').trim().split(/\s+/).filter(Boolean)
  if (wanted.length) {
    const found = Object.values(all).flat().filter(([, words]) => wanted.every(w => words.includes(w)))
    found.sort((a, b) => b[1].startsWith(wanted[0]) - a[1].startsWith(wanted[0]))
    grid.replaceChildren(found.length ? section('Fundet', found.slice(0, 80)) : make('p', 'hint', 'Ingen emojis passer.'))
  } else {
    const last = recent()
    grid.replaceChildren(...(last.length ? [section('Senest brugt', last.map(e => [e, '']))] : []), ...GROUPS.map(([id, , title]) => section(title, all[id])))
  }
  grid.scrollTop = 0
}
search.oninput = draw
search.onkeydown = e => {
  if (e.key !== 'Enter') return
  e.preventDefault()
  grid.querySelector('button')?.click()
}
grid.onclick = e => {
  const {emoji} = e.target.closest('button')?.dataset ?? {}
  if (!emoji) return
  usedEmoji(emoji)
  picked(emoji)
  panel.hidePopover()
}

/** Opens the emojis next to a button. pick(emoji) is called with the one that is chosen. */
export const openEmojis = async (anchor, pick) => {
  all ??= await fetch('/emoji.json').then(r => r.json())
  picked = pick
  search.value = ''
  draw()
  // What is outside an open dialog can't be used.
  ;(anchor.closest('dialog') ?? document.body).append(panel)
  panel.showPopover()
  placeBeside(panel, anchor)
  search.focus()
}

/** Puts a popover above or below what opened it, inside the window. */
export const placeBeside = (popover, anchor) => {
  const at = anchor.getBoundingClientRect()
  const {width, height} = popover.getBoundingClientRect()
  const top = at.top - height - 6 >= 8 ? at.top - height - 6 : Math.min(at.bottom + 6, innerHeight - height - 8)
  popover.style.left = `${Math.max(8, Math.min(at.right - width, innerWidth - width - 8))}px`
  popover.style.top = `${Math.max(8, top)}px`
}

/** A small menu: [[icon, text, act, danger], …]. A text by itself is a heading. */
export const openMenu = (anchor, items) => {
  const menu = $('menu')
  menu.replaceChildren(...items.filter(Boolean).map(item => {
    if (typeof item === 'string') return make('small', '', item)
    const [icon, text, act, danger] = item
    const b = Object.assign(make('button', danger ? 'wide risky' : 'wide'), {type: 'button', innerHTML: icon})
    b.role = 'menuitem'
    b.append(text)
    b.onclick = () => {
      menu.hidePopover()
      act()
    }
    return b
  }))
  // Nothing outside what is on a full screen can be clicked.
  ;(document.fullscreenElement ?? document.body).append(menu)
  menu.showPopover()
  placeBeside(menu, anchor)
  menu.querySelector('button')?.focus()
}
$('menu').onclick = $('menu').ondblclick = e => e.stopPropagation() // what it lies in may do something else
$('menu').onkeydown = e => {
  const step = {ArrowDown: 1, ArrowUp: -1}[e.key]
  if (!step) return
  e.preventDefault()
  const all = [...$('menu').querySelectorAll('button')]
  all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus()
}
