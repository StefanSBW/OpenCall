import {CAMERA, SCREEN_MODES} from './config.js'

const device = id => (id ? {deviceId: {exact: id}} : {})

// Falls back to the default device when a saved one is unplugged.
const withFallback = async (id, open) => {
  try {
    return await open(id)
  } catch (err) {
    if (id && err.name === 'OverconstrainedError') return open('')
    throw err
  }
}

export const openMic = ({mic, noise}) =>
  withFallback(mic, async id => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {...device(id), echoCancellation: true, noiseSuppression: noise === 'standard', autoGainControl: noise !== 'off', sampleRate: 48000}
    })
    return stream.getAudioTracks()[0]
  })

export const openCamera = ({cam}) =>
  withFallback(cam, async id => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        ...device(id),
        width: {ideal: CAMERA.width},
        height: {ideal: CAMERA.height},
        frameRate: {ideal: CAMERA.fps}
      }
    })
    const track = stream.getVideoTracks()[0]
    track.contentHint = CAMERA.hint
    return track
  })

/**
 * A screen only gives a new frame when something on it changes, so the frame rate would jump up and down with what is
 * shown. This repeats the newest one in the breaks. A repeated frame takes up almost nothing on the line.
 */
export const refill = (source, fps) => {
  const {readable} = new MediaStreamTrackProcessor({track: source})
  const track = new MediaStreamTrackGenerator({kind: 'video'})
  const worker = new Worker('/refill-worker.js')
  const {writable} = track
  worker.postMessage({readable, writable, fps}, [readable, writable])
  const stop = track.stop.bind(track)
  track.stop = () => {
    source.stop()
    stop()
    worker.terminate()
  }
  source.onended = () => {
    track.stop()
    track.dispatchEvent(new Event('ended')) // stop() doesn't tell by itself
  }
  return track
}

/** Captures the source already chosen in the main process, at its own resolution. */
export const openScreen = async ({mode, audio, height = 0}) => {
  const {fps, hint} = SCREEN_MODES[mode]
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {frameRate: {ideal: fps, max: fps}, ...(height && {height: {max: height}, width: {max: Math.round((height * 32) / 9)}})},
    audio: audio && {
      // Leaves OpenCall out of the captured sound, so the others don't hear themselves.
      restrictOwnAudio: true,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2
    }
  })
  const video = refill(stream.getVideoTracks()[0], fps)
  const [sound = null] = stream.getAudioTracks()
  video.contentHint = hint
  if (sound) sound.contentHint = 'music'
  return {video, sound}
}

/** Measures how loud a track is. level() is about 0 to 0.3 for a voice. */
export const openMeter = track => {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  return {
    close: () => context.close(),
    level: () => {
      analyser.getFloatTimeDomainData(samples)
      return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
    }
  }
}

export const listDevices = async () => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const of = kind => devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'communications')
  return {mic: of('audioinput'), cam: of('videoinput'), speaker: of('audiooutput')}
}
