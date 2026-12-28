import {prefs} from './ui.js'

const TUNES = {
  // [start in seconds, frequency, length]
  incoming: {every: 3000, volume: 0.16, notes: [[0, 659, 0.32], [0.18, 784, 0.32], [0.36, 988, 0.5], [0.9, 659, 0.32], [1.08, 784, 0.32], [1.26, 988, 0.6]]},
  outgoing: {every: 4000, volume: 0.05, notes: [[0, 440, 0.9]]}
}

let current = null

const stop = () => {
  clearInterval(current?.timer)
  current?.context.close()
  current = null
}

/** Plays 'incoming' or 'outgoing' over and over, or stops with null. */
export const ringTone = name => {
  if (current?.name === name || (!current && !name)) return
  stop()
  if (!name) return
  const {every, volume, notes} = TUNES[name]
  const context = new AudioContext()
  if (prefs.speaker) context.setSinkId(prefs.speaker).catch(err => console.warn('ring tone', err))
  const play = () => {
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
  play()
  current = {name, context, timer: setInterval(play, every)}
}
