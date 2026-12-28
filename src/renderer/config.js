export const APP_ID = 'app.opencall.desktop/v1'

// Public Nostr relays used at the same time to find the others. One working relay in common is enough.
export const RELAY_COUNT = 10

// STUN only tells each computer its public address. No sound or video passes through these servers.
// If a network blocks direct connections, add a TURN server here:
//   {urls: 'turn:turn.example.com:3478', username: '…', credential: '…'}
export const ICE_SERVERS = [
  {urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']}
]

export const MIC_BITRATE = 128_000
export const SCREEN_AUDIO_BITRATE = 256_000
export const START_BITRATE_KBPS = 4000

export const CAMERA = {width: 1920, height: 1080, fps: 30, bitrate: 8_000_000, hint: 'motion'}

// Shared screens and their sound are held back this long by the viewer, to even out small gaps on the way.
// People talking are not delayed.
export const SCREEN_BUFFER_MS = 400

export const SCREEN_MODES = {
  sharp: {fps: 30, bitrate: 15_000_000, hint: 'detail'},
  smooth: {fps: 60, bitrate: 25_000_000, hint: 'motion'}
}
