export const APP_ID = 'app.opencall.desktop/v1'

// Public Nostr relays used at the same time to find the others. One working relay in common is enough.
export const RELAY_COUNT = 10

// Public Nostr relays that carry messages, presence and call requests between contacts. Everything is encrypted.
// They also hold a message until the receiver is online again. One working relay in common is enough, so contacts
// must share this list: only ever change a few at a time.
export const MAILBOX_RELAYS = [
  'wss://nos.lol',
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://offchain.pub',
  'wss://relay.snort.social',
  'wss://nostr-pub.wellorder.net',
  'wss://relay.nostr.net'
]
export const KEEP_DAYS = 30 // how long the relays are asked to hold a message, and how long we keep trying

// STUN only tells each computer its public address. No sound or video passes through these servers.
// If a network blocks direct connections, add a TURN server here:
//   {urls: 'turn:turn.example.com:3478', username: '…', credential: '…'}
export const ICE_SERVERS = [
  {urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']}
]

export const MIC_BITRATE = 128_000
// Someone's ring lights up for sounds louder than this: about -50 dB, which is quieter than most keyboards.
export const AUDIBLE = 0.003
export const SCREEN_AUDIO_BITRATE = 256_000
export const START_BITRATE_KBPS = 4000

// What to give up, step by step, when the line or the PC can't keep up. Moving pictures keep their frame rate and get
// smaller. Text keeps its size as long as possible.
const KEEP_FPS = [{}, {scale: 1.5}, {scale: 2}, {scale: 3}]
const KEEP_SIZE = [{}, {fps: 20}, {fps: 15}, {fps: 10}, {fps: 10, scale: 1.5}, {fps: 10, scale: 2}]

export const CAMERA = {width: 1920, height: 1080, fps: 30, bitrate: 8_000_000, hint: 'motion', steps: KEEP_FPS}

// Shared screens and their sound are held back this long by the viewer, to even out small gaps on the way.
// People talking are not delayed.
export const SCREEN_BUFFER_MS = 400

export const SCREEN_MODES = {
  sharp: {fps: 30, bitrate: 15_000_000, hint: 'detail', steps: KEEP_SIZE},
  smooth: {fps: 60, bitrate: 25_000_000, hint: 'motion', steps: KEEP_FPS}
}

export const FILE_ICE_WAIT_MS = 2500
export const PICTURE_MAX = 25 * 1024 * 1024 // larger ones are shared as files instead
// A profile picture that moves is made into a small animation, which contacts fetch directly.
export const MOTION_FRAMES = 150
export const MOTION_FRAME_MAX = 27_000 // bytes
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']
export const GIF_TYPES = ['image/gif', 'image/webp'] // what the user's own collection can hold
// While the sender is in a call, files leave most of the line to sound and picture.
export const FILE_RATE_IN_CALL = 500_000 // bytes per second
