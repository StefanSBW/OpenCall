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

/**
 * Our own microphone, ready to be sent. Unless the user has asked for something the browser can't do by itself, the sound
 * goes straight through untouched.
 *
 * Returns {track, raw, level(), open(), adjust(prefs), stop()}. adjust() returns false if the microphone must be opened again.
 * `simple` says that the user's wishes couldn't be met, and the plain microphone is used instead.
 */
export const openVoice = async wishes => {
  const prefs = {...wishes} // the original goes on changing
  const raw = await openMic(prefs)
  const plain = simple => {
    const meter = openMeter(raw)
    return {
      track: raw, raw, simple,
      level: meter.level,
      open: () => true,
      adjust: next => !needsWork(next) && next.noise === prefs.noise,
      stop: () => {
        meter.close()
        raw.stop()
      }
    }
  }
  if (!needsWork(prefs)) return plain(false)

  const context = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'})
  try {
    const [compiled] = await Promise.all([prefs.noise === 'strong' ? denoiser() : null, context.audioWorklet.addModule('/voice-worklet.js')])
    const node = new AudioWorkletNode(context, 'voice', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
      processorOptions: {module: compiled, ...settings(prefs)}
    })
    let heard = {level: 0, open: true}
    node.port.onmessage = ({data}) => (heard = data)
    node.onprocessorerror = () => console.error('The voice worklet stopped')
    const out = context.createMediaStreamDestination()
    out.channelCount = 1
    context.createMediaStreamSource(new MediaStream([raw])).connect(node).connect(out)
    const [track] = out.stream.getAudioTracks()
    track.contentHint = 'speech'
    return {
      track, raw, simple: false,
      level: () => heard.level,
      open: () => heard.open,
      adjust: next => {
        if (next.noise !== prefs.noise) return false
        node.port.postMessage(settings(next))
        return true
      },
      stop: () => {
        track.stop()
        raw.stop()
        context.close()
      }
    }
  } catch (err) {
    console.warn('voice', err)
    context.close()
    return plain(true)
  }
}
