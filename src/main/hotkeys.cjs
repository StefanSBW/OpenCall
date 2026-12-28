const NAMES = ['talk', 'mute', 'deafen']
const MOUSE = {3: 'Musens midterknap', 4: 'Museknap 4', 5: 'Museknap 5'}
const DANISH = {
  Space: 'Mellemrum', Ctrl: 'Venstre Ctrl', CtrlRight: 'Højre Ctrl', Alt: 'Venstre Alt', AltRight: 'Alt Gr', Shift: 'Venstre Shift',
  ShiftRight: 'Højre Shift', Meta: 'Windows-tasten', Backquote: '½', ArrowLeft: 'Pil venstre', ArrowRight: 'Pil højre', ArrowUp: 'Pil op',
  ArrowDown: 'Pil ned', Semicolon: 'Æ', Quote: 'Ø', BracketLeft: 'Å', Backspace: 'Slet tilbage', PageUp: 'Page Up', PageDown: 'Page Down'
}
const MODIFIERS = new Set(['Ctrl', 'CtrlRight', 'Alt', 'AltRight', 'Shift', 'ShiftRight', 'Meta', 'MetaRight'])

/**
 * Shortcuts that work while another program is in front. Windows only tells us about keys while a call is running or a
 * shortcut is being chosen, and nothing but the chosen shortcuts is looked at or kept.
 *
 * A shortcut is {key, ctrl, alt, shift, label}, where key is 'k57' for a key or 'm4' for a mouse button.
 */
const createHotkeys = ({hook, keys, onHotkey}) => {
  const nameOf = Object.fromEntries(Object.entries(keys).map(([name, code]) => [code, name]))
  let chosen = {}
  let active = false
  let capture = null // {resolve, modifier}
  let running = false
  const down = new Set() // names of the shortcuts that are held down

  const update = () => {
    const need = Boolean(capture) || (active && NAMES.some(n => chosen[n]))
    if (need === running) return
    running = need
    if (need) return hook.start()
    hook.stop()
    for (const name of down) onHotkey({name, down: false})
    down.clear()
  }

  const describe = (key, label, {ctrlKey, altKey, shiftKey}) => {
    const held = {ctrl: ctrlKey === true, alt: altKey === true, shift: shiftKey === true}
    return {key, ...held, label: [held.ctrl && 'Ctrl', held.alt && 'Alt', held.shift && 'Shift', label].filter(Boolean).join(' + ')}
  }
  const done = shortcut => {
    const {resolve} = capture
    capture = null
    resolve(shortcut)
    update()
  }

  const pressed = (key, event, label) => {
    if (capture) {
      const name = nameOf[event.keycode]
      if (key === `k${keys.Escape}`) return done(null)
      // A key such as Ctrl can be chosen by itself, but may also be the beginning of a combination.
      if (MODIFIERS.has(name)) return void (capture.modifier = key)
      return done(describe(key, label, event))
    }
    if (!active) return
    for (const name of NAMES) {
      const want = chosen[name]
      if (want?.key !== key || down.has(name)) continue
      // Talking must work whatever else is held down in a game.
      if (name !== 'talk' && (want.ctrl !== event.ctrlKey || want.alt !== event.altKey || want.shift !== event.shiftKey)) continue
      down.add(name)
      onHotkey({name, down: true})
    }
  }
  const released = (key, label) => {
    if (capture?.modifier === key) return done({key, ctrl: false, alt: false, shift: false, label})
    for (const name of NAMES) {
      if (chosen[name]?.key !== key || !down.delete(name)) continue
      onHotkey({name, down: false})
    }
  }
  const labelOf = code => DANISH[nameOf[code]] ?? nameOf[code] ?? `Tast ${code}`

  hook.on('keydown', e => pressed(`k${e.keycode}`, e, labelOf(e.keycode)))
  hook.on('keyup', e => released(`k${e.keycode}`, labelOf(e.keycode)))
  hook.on('mousedown', e => MOUSE[e.button] && pressed(`m${e.button}`, e, MOUSE[e.button]))
  hook.on('mouseup', e => MOUSE[e.button] && released(`m${e.button}`, MOUSE[e.button]))

  return {
    set: shortcuts => {
      chosen = Object.fromEntries(NAMES.map(n => [n, typeof shortcuts?.[n]?.key === 'string' ? shortcuts[n] : null]))
      update()
    },
    setActive: on => {
      active = on
      update()
    },
    /** Resolves to the next shortcut the user presses, null if they press Escape, or undefined if it is called off. */
    capture: () => {
      if (capture) done(undefined)
      return new Promise(resolve => {
        capture = {resolve, modifier: null}
        update()
      })
    },
    cancel: () => capture && done(undefined),
    stop: () => {
      if (running) hook.stop()
      running = false
    }
  }
}

/** The real thing, or null on a computer where keys can't be listened for. */
const startHotkeys = onHotkey => {
  try {
    const {uIOhook, UiohookKey} = require('uiohook-napi')
    return createHotkeys({hook: uIOhook, keys: UiohookKey, onHotkey})
  } catch (err) {
    console.warn('hotkeys', err.message)
    return null
  }
}

module.exports = {createHotkeys, startHotkeys}
