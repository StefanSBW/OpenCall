import {ICE_SERVERS, SCREEN_AUDIO_BITRATE, SCREEN_BUFFER_MS, START_BITRATE_KBPS} from './config.js'
import {fastVideoStart, highQualityAudio, preferH264, preferRed} from './sdp.js'

export const SLOTS = ['mic', 'cam', 'screen', 'screenAudio']
const KIND = {mic: 'audio', cam: 'video', screen: 'video', screenAudio: 'audio'}

/**
 * The direct media connection to one other person.
 *
 * All four media slots are negotiated once, up front. Turning a camera or screen share on or off only swaps the
 * track in its slot, so nothing is renegotiated during a call. Only the initiator ever makes offers.
 * The 'app' data channel carries JSON messages (who is muted now, playback sync later).
 */
export class MediaLink {
  #pc
  #channel
  #signal
  #initiator
  #events
  #slots = {}
  #wanted = {}
  #shape = {} // slot → what this person needs of it, see upload.js
  #candidates = []
  #work = Promise.resolve()
  #recovery = null
  #closed = false

  constructor({sid, initiator, signal, onState, onMessage, onOpen, onClosed}) {
    this.sid = sid
    this.#initiator = initiator
    this.#signal = data => signal({sid, ...data})
    this.#events = {onState, onMessage, onClosed}
    const pc = (this.#pc = new RTCPeerConnection({iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle'}))
    pc.onicecandidate = e => e.candidate && this.#signal({candidate: e.candidate.toJSON()})
    pc.onconnectionstatechange = () => this.#stateChanged()

    this.#channel = pc.createDataChannel('app', {negotiated: true, id: 0})
    this.#channel.onopen = () => onOpen()
    this.#channel.onclose = () => !this.#closed && this.#events.onClosed()
    this.#channel.onmessage = e => {
      try {
        onMessage(JSON.parse(e.data))
      } catch (err) {
        console.warn('Ignored a bad message', err)
      }
    }

    if (initiator) {
      const streams = this.#outgoingStreams()
      for (const slot of SLOTS) {
        this.#adopt(slot, pc.addTransceiver(KIND[slot], {direction: 'sendrecv', streams: [streams[slot]]}))
      }
      this.#run(() => this.#offer())
    }
  }

  get state() {
    return this.#pc.connectionState
  }

  /** Remote track for a slot. It exists from the start and stays the same for the whole call. */
  track(slot) {
    return this.#slots[slot]?.receiver.track ?? null
  }

  receiver(slot) {
    return this.#slots[slot]?.receiver ?? null
  }

  stats() {
    return this.#pc.getStats()
  }

  send(message) {
    if (this.#channel.readyState === 'open') this.#channel.send(JSON.stringify(message))
  }

  setTrack(slot, track, limits = {}) {
    this.#wanted[slot] = {track, limits}
    return this.#run(() => this.#apply(slot))
  }

  /** Sends less of a picture that this person shows small, or nothing of one they have hidden. */
  setShape(slot, shape) {
    if (JSON.stringify(shape) === JSON.stringify(this.#shape[slot])) return
    this.#shape[slot] = shape
    return this.#run(() => this.#apply(slot))
  }

  handleSignal({offer, answer, candidate, restart}) {
    return this.#run(async () => {
      if (offer) await this.#acceptOffer(offer)
      else if (answer) await this.#setRemote('answer', answer)
      else if (restart && this.#initiator) await this.#offer({iceRestart: true})
      else if (candidate) {
        if (this.#pc.remoteDescription) await this.#pc.addIceCandidate(candidate)
        else this.#candidates.push(candidate)
      }
    })
  }

  close() {
    this.#closed = true
    clearTimeout(this.#recovery)
    this.#pc.close()
  }

  // Mic + camera and screen + computer sound are paired, so the receiver keeps each pair in sync.
  #outgoingStreams() {
    const person = new MediaStream()
    const screen = new MediaStream()
    return {mic: person, cam: person, screen, screenAudio: screen}
  }

  #adopt(slot, transceiver) {
    this.#slots[slot] = transceiver
    // The same buffer on both keeps the sound in step with the picture.
    if (slot === 'screen' || slot === 'screenAudio') transceiver.receiver.jitterBufferTarget = SCREEN_BUFFER_MS
    if (KIND[slot] === 'video') {
      transceiver.setCodecPreferences(preferH264(RTCRtpReceiver.getCapabilities('video').codecs))
    } else if (slot === 'mic') transceiver.setCodecPreferences(preferRed(RTCRtpReceiver.getCapabilities('audio').codecs))
  }

  // One step at a time, so signalling and track changes can't interleave.
  #run(step) {
    this.#work = this.#work.then(async () => {
      if (this.#closed) return
      try {
        await step()
      } catch (err) {
        if (!this.#closed) console.error('Media link', err)
      }
    })
    return this.#work
  }

  async #offer(options) {
    const {sdp} = await this.#pc.createOffer(options)
    const offer = highQualityAudio(sdp, SCREEN_AUDIO_BITRATE)
    await this.#pc.setLocalDescription({type: 'offer', sdp: offer})
    this.#signal({offer})
  }

  async #acceptOffer(sdp) {
    await this.#setRemote('offer', sdp)
    if (!this.#slots.mic) {
      const streams = this.#outgoingStreams()
      this.#pc.getTransceivers().forEach((transceiver, i) => {
        const slot = SLOTS[i]
        transceiver.direction = 'sendrecv'
        transceiver.sender.setStreams(streams[slot])
        this.#adopt(slot, transceiver)
      })
      for (const slot of SLOTS) await this.#apply(slot)
    }
    const created = await this.#pc.createAnswer()
    const answer = highQualityAudio(created.sdp, SCREEN_AUDIO_BITRATE)
    await this.#pc.setLocalDescription({type: 'answer', sdp: answer})
    this.#signal({answer})
    this.#events.onState()
  }

  async #setRemote(type, sdp) {
    await this.#pc.setRemoteDescription({type, sdp: fastVideoStart(sdp, START_BITRATE_KBPS)})
    for (const candidate of this.#candidates.splice(0)) await this.#pc.addIceCandidate(candidate)
  }

  async #apply(slot) {
    const sender = this.#slots[slot]?.sender
    const wanted = this.#wanted[slot]
    if (!sender || !wanted) return
    if (sender.track !== wanted.track) await sender.replaceTrack(wanted.track)
    const params = sender.getParameters()
    if (!wanted.track || !params.encodings?.length) return
    const {bitrate, fps, scale = 1, active = true} = {...wanted.limits, ...this.#shape[slot]}
    const encoding = params.encodings[0]
    if (bitrate) encoding.maxBitrate = bitrate
    if (KIND[slot] === 'audio') {
      encoding.priority = 'high'
      encoding.networkPriority = 'high'
    } else {
      encoding.active = active
      encoding.scaleResolutionDownBy = scale
      if (fps) encoding.maxFramerate = fps
      // When the line or the PC can't keep up, drop frames rather than resolution.
      params.degradationPreference = 'maintain-resolution'
    }
    await sender.setParameters(params)
  }

  #stateChanged() {
    const {connectionState} = this.#pc
    clearTimeout(this.#recovery)
    if (connectionState === 'connected') this.#run(async () => {
      for (const slot of SLOTS) await this.#apply(slot)
    })
    else if (connectionState === 'disconnected') this.#recovery = setTimeout(() => this.#restart(), 3000)
    else if (connectionState === 'failed') this.#restart()
    this.#events.onState()
  }

  #restart() {
    if (this.#initiator) this.#run(() => this.#offer({iceRestart: true}))
    else this.#signal({restart: true})
  }
}
