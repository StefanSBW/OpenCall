import {cleanStyle, FONTS, NORMAL_WEIGHT, weightIn} from './looks.js'
import {$, drawName, looks, make} from './ui.js'

const COLOURS = {
  Gul: '#f2b84b', Orange: '#ff8a5c', Rød: '#ff7a85', Lyserød: '#ff8fd0', Lilla: '#b89bff', Blå: '#7db4ff', Turkis: '#4fd6d6', Grøn: '#6fd88f'
}

/** Fills a box with colours to choose from. Returns show(colour), which marks the one in use. */
export const colourRow = (box, none, pick) => {
  const swatch = (label, colour) => {
    const button = Object.assign(make('button', colour ? '' : 'no'), {type: 'button', title: label, onclick: () => pick(colour)})
    button.setAttribute('aria-label', label)
    button.dataset.colour = colour
    if (colour) button.style.setProperty('--swatch', colour)
    return button
  }
  const buttons = [swatch(none, ''), ...Object.entries(COLOURS).map(([label, colour]) => swatch(label, colour))]
  const own = make('label')
  own.title = 'Vælg din egen farve'
  const input = Object.assign(make('input'), {type: 'color', oninput: () => pick(input.value)})
  input.setAttribute('aria-label', own.title)
  own.append(input)
  box.querySelector('div').append(...buttons, own)
  return (colour = '') => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.colour === colour))
    own.setAttribute('aria-pressed', String(!buttons.some(b => b.dataset.colour === colour)))
    if (colour) input.value = colour
  }
}

/**
 * Where the user picks a style, for themselves or for a group. The elements' ids begin with `prefix`. onChange is called
 * after every change.
 */
export class StyleEditor {
  #style = {}
  #name = ''
  #onChange
  #el // the element with this name
  #show = {}

  constructor(prefix, onChange) {
    this.#el = name => $(`${prefix}-${name}`)
    this.#onChange = onChange
    this.#el('fonts').querySelector('div').append(...Object.entries(FONTS).map(([font, {label}]) => {
      const button = Object.assign(make('button'), {type: 'button', onclick: () => this.#change({font})})
      button.dataset.font = font
      button.append(make('span'), make('small', '', label))
      return button
    }))
    this.#el('weight').oninput = e => this.#change({weight: Number(e.target.value)})
    this.#el('italic').onchange = e => this.#change({italic: e.target.checked})
    this.#el('reset').onclick = () => this.set(null)
    for (const [part, none] of [['colour', 'Almindelig'], ['colour2', 'Kun én farve'], ['frame', 'Ingen ramme']]) {
      this.#show[part] = colourRow(this.#el(part), none, colour => this.#change({[part]: colour}))
    }
  }

  get() {
    return cleanStyle(this.#style)
  }
  set(style) {
    this.#style = {...style}
    this.#draw()
  }
  setName(name) {
    this.#name = name
    this.#drawFonts()
  }

  #change(change) {
    Object.assign(this.#style, change)
    this.#draw()
  }

  #draw() {
    const {font = 'standard', weight = NORMAL_WEIGHT, italic, colour} = this.#style
    const [least, most] = FONTS[font].weights
    Object.assign(this.#el('weight'), {min: String(least), max: String(most), disabled: least === most})
    this.#el('weight').value = String(weightIn(font, weight))
    this.#el('weight').title = least === most ? 'Skrifttypen har kun én tykkelse' : ''
    this.#el('italic').checked = Boolean(italic)
    for (const part in this.#show) this.#show[part](this.#style[part])
    this.#el('colour2').hidden = !colour
    this.#drawFonts()
    this.#onChange()
  }

  /** Every font shows the user's own name. */
  #drawFonts() {
    for (const button of this.#el('fonts').querySelectorAll('button')) {
      const {font} = button.dataset
      button.setAttribute('aria-pressed', String(font === (this.#style.font ?? 'standard')))
      drawName(button.querySelector('span'), {key: looks.me, style: {font}}, [...(this.#name || 'Navn')].slice(0, 9).join(''))
    }
  }
}
