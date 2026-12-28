import {AUDIBLE} from './config.js'
import {openMeter, openMic} from './media.js'

let module = null
/** The noise remover, fetched the first time it is needed. */
const denoiser = () => {
  module ??= fetch('/rnnoise.wasm').then(res => res.arrayBuffer()).then(bytes => WebAssembly.compile(bytes))
  module.catch(() => (module = null))
  return module
}

const settings = ({gain, gate}) => ({gain: gain / 100, gate: gate ? gate - 80 : null})
const needsWork = ({noise, gain, gate}) => noise === 'strong' || gain !== 100 || gate > 0

/** Without a limit, faint hiss isn't worth showing. With one, the user has decided what counts, so all that gets through does. */
const isAudible = (sent, {gate}) => sent > (gate ? 0.0001 : AUDIBLE)

/**
 * Our own microphone, ready to be sent. Unless the user has asked for something the browser can't do by itself, the sound
 * goes straight through untouched, and is only measured on the side.
 *
 * Returns {track, raw, listen(fn), adjust(prefs), stop()}. adjust() returns false if the microphone must be opened again.
 * listen() calls fn({level, audible}) about 20 times a second, and returns what stops it. Nothing in between is missed, not
 * even the click of a key: `level` is the loudest since the last call, from 0 to 1, as the gate hears it, also while the
 * microphone is turned off. `audible` says whether any of it was let through to the others.
 * `simple` says that the user's wishes couldn't be met, and the plain microphone is used instead.
 */
export const openVoice = async wishes => {
  let prefs = {...wishes} // the original goes on changing
  const raw = await openMic(prefs)
  const listeners = new Set()
  const heard = ({level, sent}) => {
    for (const fn of listeners) fn({level, audible: isAudible(sent, prefs)})
  }
  const listen = fn => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  const works = needsWork(prefs)
  const adjustPlain = next => !needsWork(next) && next.noise === prefs.noise

  const context = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'})
  try {
    const [compiled] = await Promise.all([prefs.noise === 'strong' ? denoiser() : null, context.audioWorklet.addModule('/voice-worklet.js')])
    const node = new AudioWorkletNode(context, 'voice', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
      processorOptions: {module: compiled, ...settings(prefs)}
    })
    node.port.onmessage = ({data}) => heard(data)
    node.onprocessorerror = () => console.error('The voice worklet stopped')
    const out = context.createMediaStreamDestination()
    out.channelCount = 1
    context.createMediaStreamSource(new MediaStream([raw])).connect(node).connect(out)
    // A copy can be turned off while the original is still measured.
    const track = works ? out.stream.getAudioTracks()[0] : raw.clone()
    if (works) track.contentHint = 'speech'
    return {
      track, raw, listen, simple: false,
      adjust: next => {
        if (works ? next.noise !== prefs.noise : !adjustPlain(next)) return false
        prefs = {...next}
        node.port.postMessage(settings(next))
        return true
      },
      stop: () => {
        listeners.clear()
        track.stop()
        raw.stop()
        context.close()
      }
    }
  } catch (err) {
    console.warn('voice', err)
    context.close()
    const track = raw.clone()
    const meter = openMeter(raw)
    prefs = {...prefs, gate: 0, gain: 100}
    const timer = setInterval(() => {
      const level = meter.level()
      heard({level, sent: level})
    }, 20)
    return {
      track, raw, listen,
      simple: works,
      adjust: adjustPlain,
      stop: () => {
        clearInterval(timer)
        listeners.clear()
        meter.close()
        track.stop()
        raw.stop()
      }
    }
  }
}
