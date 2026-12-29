import {renderSound, soundFor} from './tones.js'
import {prefs} from './ui.js'

const playOn = (context, volume, notes) => {
  for (const [start, frequency, length] of notes) {
    const at = context.currentTime + start
    const tone = new OscillatorNode(context, {type: 'triangle', frequency})
    const gain = new GainNode(context, {gain: 0})
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(volume, at + 0.02)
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
  playOn(context, 0.06, BLIPS[name])
  setTimeout(() => context.close(), 700)
}

// ---------- Chosen sounds ----------

const OUTGOING = 0.2 // we are only waiting, so it stays in the background
const PINGS_APART = 1500

/** `kind` is as in tones.js. Everything but 'outgoing' has a volume the user decides. */
const loudness = kind => (kind === 'incoming' ? prefs.ring / 100 : kind === 'message' ? prefs.ping / 100 : OUTGOING)

/** Plays one of the sounds in tones.js, over and over if it is to `loop`. Returns what stops it. `ended` is called however it ends. */
const start = (kind, {volume = loudness(kind), loop = false, ended = () => {}} = {}) => {
  const id = prefs.tones[kind]
  const context = openContext()
  let over = false
  const stop = () => {
    if (over) return
    over = true
    context.close()
    ended()
  }
  const play = async () => {
    const buffer = await renderSound(soundFor(kind, id), context.sampleRate)
    if (over) return
    const source = new AudioBufferSourceNode(context, {buffer, loop})
    source.connect(new GainNode(context, {gain: volume})).connect(context.destination)
    source.onended = stop
    source.start()
  }
  play().catch(err => {
    console.warn('sound', err)
    stop()
  })
  return stop
}
const isSilent = kind => prefs.tones[kind] === 'none' || !loudness(kind)

let ringing = null

/** Plays the sound for 'incoming' or 'outgoing' over and over, or stops with null. */
export const ringTone = kind => {
  if ((ringing?.kind ?? null) === kind) return
  ringing?.stop()
  ringing = null
  if (!kind) return
  stopTrying()
  ringing = {kind, stop: isSilent(kind) ? () => {} : start(kind, {loop: true})}
}

let lastPing = -PINGS_APART
/** The sound for a message. Many at once, as after having been offline, are only heard as one. */
export const ping = () => {
  if (isSilent('message') || prefs.tones.message === 'windows' || performance.now() - lastPing < PINGS_APART) return
  lastPing = performance.now()
  start('message')
}

export let stopTrying = () => {}
/** Plays the chosen sound once, instead of the one that is being tried. `ended` is called when it is over or stopped. */
export const trySound = (kind, {volume, ended = () => {}} = {}) => {
  stopTrying()
  if (isSilent(kind) && !volume) return ended()
  const stop = (stopTrying = start(kind, {
    volume,
    ended: () => {
      if (stopTrying === stop) stopTrying = () => {}
      ended()
    }
  }))
}
