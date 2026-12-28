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
      audio: {...device(id), echoCancellation: true, noiseSuppression: noise, autoGainControl: noise, sampleRate: 48000}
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

/** Captures the source already chosen in the main process, at its own resolution. */
export const openScreen = async ({mode, audio}) => {
  const {fps, hint} = SCREEN_MODES[mode]
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {frameRate: {ideal: fps, max: fps}},
    audio: audio && {
      // Leaves OpenCall out of the captured sound, so the others don't hear themselves.
      restrictOwnAudio: true,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2
    }
  })
  const [video] = stream.getVideoTracks()
  const [sound = null] = stream.getAudioTracks()
  video.contentHint = hint
  if (sound) sound.contentHint = 'music'
  return {video, sound}
}

export const listDevices = async () => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const of = kind => devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'communications')
  return {mic: of('audioinput'), cam: of('videoinput'), speaker: of('audiooutput')}
}
