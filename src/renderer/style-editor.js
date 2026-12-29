import {cleanStyle, FONTS, NORMAL_WEIGHT, weightIn} from './looks.js'
import {$, drawName, looks, make} from './ui.js'

const COLOURS = {
  Gul: '#f2b84b', Orange: '#ff8a5c', Rød: '#ff7a85', Lyserød: '#ff8fd0', Lilla: '#b89bff', Blå: '#7db4ff', Turkis: '#4fd6d6', Grøn: '#6fd88f'
}

/** The part of the profile where the user picks a style. onChange is called after every change. */
export class StyleEditor {
  #style = {}
  #name = ''
  #onChange

  constructor(onChange) {
    this.#onChange = onChange
    $('style-fonts').querySelector('div').append(...Object.entries(FONTS).map(([font, {label}]) => {
      const button = Object.assign(make('button'), {type: 'button', onclick: () => this.#change({font})})
      button.dataset.font = font
      button.append(make('span'), make('small', '', label))
      return button
    }))
    $('style-weight').oninput = e => this.#change({weight: Number(e.target.value)})
    $('style-italic').onchange = e => this.#change({italic: e.target.checked})
    $('style-reset').onclick = () => this.set(null)
    for (const [part, none] of [['colour', 'Almindelig'], ['colour2', 'Kun én farve'], ['frame', 'Ingen ramme']]) this.#colours(part, none)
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

  #colours(part, none) {
    const swatch = (label, colour) => {
      const button = Object.assign(make('button', colour ? '' : 'no'), {type: 'button', title: label, onclick: () => this.#change({[part]: colour})})
      button.setAttribute('aria-label', label)
      button.dataset.colour = colour
      if (colour) button.style.setProperty('--swatch', colour)
      return button
    }
    const own = make('label')
    own.title = 'Vælg din egen farve'
    const input = Object.assign(make('input'), {type: 'color', oninput: () => this.#change({[part]: input.value})})
    input.setAttribute('aria-label', own.title)
    own.append(input)
    $(`style-${part}`).querySelector('div').append(swatch(none, ''), ...Object.entries(COLOURS).map(([label, colour]) => swatch(label, colour)), own)
  }

  #draw() {
    const {font = 'standard', weight = NORMAL_WEIGHT, italic, colour} = this.#style
    const [least, most] = FONTS[font].weights
    Object.assign($('style-weight'), {min: String(least), max: String(most), disabled: least === most})
    $('style-weight').value = String(weightIn(font, weight))
    $('style-weight').title = least === most ? 'Skrifttypen har kun én tykkelse' : ''
    $('style-italic').checked = Boolean(italic)
    for (const part of ['colour', 'colour2', 'frame']) {
      const now = this.#style[part] ?? ''
      const box = $(`style-${part}`)
      const own = box.querySelector('label')
      let known = false
      for (const button of box.querySelectorAll('button')) {
        const on = button.dataset.colour === now
        known ||= on
        button.setAttribute('aria-pressed', String(on))
      }
      own.setAttribute('aria-pressed', String(!known))
      if (now) own.querySelector('input').value = now
    }
    $('style-colour2').hidden = !colour
    this.#drawFonts()
    this.#onChange()
  }

  /** Every font shows the user's own name. */
  #drawFonts() {
    for (const button of $('style-fonts').querySelectorAll('button')) {
      const {font} = button.dataset
      button.setAttribute('aria-pressed', String(font === (this.#style.font ?? 'standard')))
      drawName(button.querySelector('span'), {key: looks.me, style: {font}}, [...(this.#name || 'Navn')].slice(0, 9).join(''))
    }
  }
}
