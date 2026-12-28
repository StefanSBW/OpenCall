import {prefs} from './ui.js'

const TUNES = {
  // [start in seconds, frequency, length]
  incoming: {every: 3000, volume: 0.16, notes: [[0, 659, 0.32], [0.18, 784, 0.32], [0.36, 988, 0.5], [0.9, 659, 0.32], [1.08, 784, 0.32], [1.26, 988, 0.6]]},
  outgoing: {every: 4000, volume: 0.05, notes: [[0, 440, 0.9]]}
}

const playOn = (context, {volume, notes}, loudness) => {
  for (const [start, frequency, length] of notes) {
    const at = context.currentTime + start
    const tone = new OscillatorNode(context, {type: 'triangle', frequency})
    const gain = new GainNode(context, {gain: 0})
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(volume * loudness, at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
    tone.connect(gain).connect(context.destination)
    tone.start(at)
    tone.stop(at + length)
  }
}
const openContext = () => {
  const context = new AudioContext()
  if (prefs.speaker) context.setSinkId(prefs.speaker).catch(err => console.warn('tone', err))
  return context
}

const BLIPS = {
  join: [[0, 523, 0.12], [0.09, 784, 0.2]],
  leave: [[0, 523, 0.12], [0.09, 349, 0.2]],
  on: [[0, 660, 0.1]],
  off: [[0, 440, 0.1]]
}
/** A short sound in a call: 'join', 'leave', 'on' or 'off'. */
export const blip = name => {
  if (!prefs.sounds) return
  const context = openContext()
  playOn(context, {volume: 0.06, notes: BLIPS[name]}, 1)
  setTimeout(() => context.close(), 700)
}

let current = null

const stop = () => {
  clearInterval(current?.timer)
  current?.context.close()
  current = null
}

/** Plays 'incoming' or 'outgoing' over and over, or stops with null. The user decides how loud 'incoming' is. */
export const ringTone = name => {
  if (current?.name === name || (!current && !name)) return
  stop()
  if (!name) return
  const context = openContext()
  const play = () => {
    const loudness = name === 'incoming' ? prefs.ring / 100 : 1
    if (loudness) playOn(context, TUNES[name], loudness)
  }
  play()
  current = {name, context, timer: setInterval(play, TUNES[name].every)}
}

let testing = null
/** Plays the ring tone once, at `percent` of full volume. */
export const testTone = percent => {
  testing?.close()
  testing = null
  if (!percent) return
  const context = (testing = openContext())
  playOn(context, TUNES.incoming, percent / 100)
  setTimeout(() => {
    if (testing !== context) return
    testing = null
    context.close()
  }, 2500)
}
