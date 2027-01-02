import {getRelaySockets, joinRoom} from 'trystero'
import {APP_ID, ICE_SERVERS, RELAY_COUNT} from './config.js'
import {MediaLink, SLOTS} from './link.js'
import {cleanStyle} from './looks.js'
import {cleanName, cleanPicture} from './people.js'
import {roomIdFor} from './room-code.js'
import {cleanDemand, splitUpload} from './upload.js'

/** Drops the connections to the public relays that find people. The ones in use are made again. */
export const renewRelays = () => {
  for (const socket of Object.values(getRelaySockets())) socket?.close()
}

const cleanState = raw => ({
  name: cleanName(raw?.name) || 'Ukendt',
  picture: cleanPicture(raw?.picture),
  style: cleanStyle(raw?.style),
  // What they say their contact key is. Good enough for showing who arrived, not proof of who it is.
  key: /^[0-9a-f]{64}$/.test(raw?.key) ? raw.key : '',
  mic: raw?.mic === true,
  cam: raw?.cam === true,
  screen: raw?.screen === true,
  screenAudio: raw?.screenAudio === true,
  deaf: raw?.deaf === true
})

/**
 * One call. Trystero finds the others through public relays and gives an encrypted channel to each of them.
 * That channel is only used to set up a MediaLink per person; everything after that goes over the link itself.
 *
 * Events: 'change' (people or their state), 'joined' and 'gone' (one person, when known by name), 'message' (from another person's app), 'unreachable' (no direct route).
 */
export class CallSession extends EventTarget {
  peers = new Map()
  #room = null
  #signalAction = null
  #selfId = ''
  #signalling = new Set()
  #failed = new Set()
  #local = {}
  #budget = 0
  #state

  constructor({name, picture, style, key}) {
    super()
    this.#state = {name, picture, style, key, mic: false, cam: false, screen: false, screenAudio: false, deaf: false}
  }

  async join(code, relayUrls) {
    const room = (this.#room = joinRoom(
      {
        appId: APP_ID,
        password: code,
        identity: 'none',
        rtcConfig: {iceServers: ICE_SERVERS},
        relayConfig: relayUrls ? {urls: relayUrls} : {redundancy: RELAY_COUNT}
      },
      await roomIdFor(code)
    ))
    this.#signalAction = room.makeAction('signal')
    this.#signalAction.onMessage((data, {peerId}) => this.#onSignal(peerId, data))
    room.onError(err => {
      console.warn('Room', err.code, err.message)
      // One failure is often just someone who closed the program. The same person failing twice is a blocked route.
      if (err.code !== 'peer-connect-failed' || this.peers.has(err.peerId)) return
      if (this.#failed.has(err.peerId)) this.#emit('unreachable')
      this.#failed.add(err.peerId)
    })
    this.#selfId = (await room.getSelf()).peerId
    room.onPeerJoin(({peerId}) => this.#onJoin(peerId))
    room.onPeerLeave(({peerId}) => this.#onLeave(peerId))
  }

  leave() {
    for (const peer of this.peers.values()) peer.link.close()
    this.peers.clear()
    return this.#room?.leave()
  }

  /** How many of the public relays are connected right now. */
  relays() {
    const sockets = Object.values(getRelaySockets())
    return {open: sockets.filter(s => s?.readyState === WebSocket.OPEN).length, total: sockets.length}
  }

  /** Puts a track in a slot (null empties it) for everyone, including people who join later. */
  setTrack(slot, track, limits) {
    this.#local[slot] = {track, limits}
    const changed = [...this.peers.values()].map(p => p.link.setTrack(slot, track, limits))
    this.#share()
    return Promise.all(changed)
  }

  /** The most that pictures may use of our upload in all, in bits per second. 0 leaves it to the connection. */
  setBudget(budget) {
    this.#budget = budget
    this.#share()
  }

  #share() {
    const peers = [...this.peers.values()]
    const limit = slot => (this.#local[slot]?.track ? this.#local[slot].limits : null)
    const shapes = splitUpload(peers.map(p => p.demand), {cam: limit('cam'), screen: limit('screen')}, this.#budget)
    peers.forEach((p, i) => {
      for (const slot of ['cam', 'screen']) if (limit(slot)) p.link.setShape(slot, shapes[i][slot])
      if (limit('screenAudio')) p.link.setShape('screenAudio', {active: p.demand.screen})
    })
  }

  setState(change) {
    Object.assign(this.#state, change)
    this.send('state', this.#state)
  }

  /** Sends a message to everyone's app. Playback sync can be built on this and the 'message' event. */
  send(type, data) {
    for (const peer of this.peers.values()) peer.link.send({type, data})
  }

  /** Tells one person how much we need of their pictures: {cam: 'full' | 'small' | 'none', screen}. */
  demand(id, demand) {
    const peer = this.peers.get(id)
    if (!peer || JSON.stringify(demand) === peer.asked) return
    peer.asked = JSON.stringify(demand)
    peer.link.send({type: 'demand', data: demand})
  }

  /** What the others call us. Known once we have joined. */
  get id() {
    return this.#selfId
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }

  #onJoin(id) {
    this.#signalling.add(id)
    // Both sides see each other join. The lowest id makes the offer, so exactly one side does.
    if (this.#selfId < id) this.#connect(id, crypto.randomUUID(), true)
  }

  #onSignal(id, data) {
    if (typeof data?.sid !== 'string') return
    let peer = this.peers.get(id)
    if (peer?.link.sid !== data.sid) {
      if (!data.offer || this.#selfId < id) return
      peer = this.#connect(id, data.sid, false)
    }
    peer.link.handleSignal(data)
  }

  #connect(id, sid, initiator) {
    this.peers.get(id)?.link.close()
    const peer = {id, state: null, link: null, demand: cleanDemand(), asked: ''}
    const current = () => this.peers.get(id) === peer
    peer.link = new MediaLink({
      sid,
      initiator,
      signal: data => this.#signalAction.send(data, {target: id}).catch(err => console.warn('Signal', err)),
      onOpen: () => peer.link.send({type: 'state', data: this.#state}),
      onMessage: message => {
        if (!current()) return
        if (message?.type === 'state') {
          const isNew = !peer.state
          peer.state = cleanState(message.data)
          this.#emit('change')
          if (isNew) this.#emit('joined', peer)
        } else if (message?.type === 'demand') {
          peer.demand = cleanDemand(message.data)
          this.#share()
          this.#emit('change')
        } else this.#emit('message', {from: id, type: message?.type, data: message?.data})
      },
      onState: () => {
        if (!current()) return
        // While the relays' channel is alive, the link repairs itself. Without it, a dead link is a person who left.
        if (peer.link.state === 'failed') {
          if (this.#signalling.has(id)) this.#emit('unreachable')
          else this.#drop(id)
        }
        this.#emit('change')
      },
      onClosed: () => current() && this.#drop(id)
    })
    this.peers.set(id, peer)
    for (const slot of SLOTS) {
      const local = this.#local[slot]
      if (local) peer.link.setTrack(slot, local.track, local.limits)
    }
    this.#share()
    this.#emit('change')
    return peer
  }

  #onLeave(id) {
    this.#signalling.delete(id)
    // Losing the signalling channel doesn't end a call that is still running directly.
    if (this.peers.has(id) && this.peers.get(id).link.state !== 'connected') this.#drop(id)
  }

  #drop(id) {
    const peer = this.peers.get(id)
    if (!peer) return
    peer.link.close()
    this.peers.delete(id)
    this.#share()
    this.#emit('change')
    if (peer.state) this.#emit('gone', peer)
  }
}
