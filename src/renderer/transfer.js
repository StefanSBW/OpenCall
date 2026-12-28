import {FILE_ICE_WAIT_MS, ICE_SERVERS} from './config.js'

export const CHUNK = 1024 * 1024
const PIECE = 64 * 1024
const HIGH_WATER = 4 * 1024 * 1024
const STALL_MS = 25_000

const wait = ms => new Promise(r => setTimeout(r, ms))

/** The whole description at once, addresses included, so setting up takes one message each way. */
const described = async pc => {
  if (pc.iceGatheringState !== 'complete') {
    await Promise.race([wait(FILE_ICE_WAIT_MS), new Promise(r => pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()))])
  }
  return pc.localDescription.sdp
}

/**
 * Moves one file over a direct connection of its own, which is encrypted end to end. The receiver asks, starting
 * from the first chunk it lacks, so an interrupted transfer goes on where it stopped.
 */
class Transfer {
  #end
  #stall
  constructor() {
    this.pc = new RTCPeerConnection({iceServers: ICE_SERVERS})
    this.pc.onconnectionstatechange = () => this.pc.connectionState === 'failed' && this.close(new Error('no direct route'))
    /** Resolves when the transfer is over, or rejects with what went wrong. */
    this.done = new Promise((resolve, reject) => (this.#end = {resolve, reject}))
    this.done.catch(() => {})
    this.alive()
  }
  /** Something moved, so the connection isn't stuck. */
  alive() {
    clearTimeout(this.#stall)
    this.#stall = setTimeout(() => this.close(new Error('stalled')), STALL_MS)
  }
  close(err) {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.#stall)
    this.pc.close()
    if (err) this.#end.reject(err)
    else this.#end.resolve()
  }
}

/** Sends chunks from `from` to the end. read(index) returns a chunk, and pace() the allowed bytes per second or 0. */
export class Sending extends Transfer {
  async offer({from, size, read, pace}) {
    const channel = this.pc.createDataChannel('file')
    channel.bufferedAmountLowThreshold = HIGH_WATER / 4
    channel.onclose = () => this.close() // the receiver closes when it has everything
    channel.onopen = () => this.#send(channel, from, size, read, pace).catch(err => this.close(err))
    await this.pc.setLocalDescription(await this.pc.createOffer())
    return described(this.pc)
  }
  async answered(sdp) {
    await this.pc.setRemoteDescription({type: 'answer', sdp})
  }
  async #send(channel, from, size, read, pace) {
    for (let index = from; index * CHUNK < size && !this.closed; index++) {
      const chunk = await read(index)
      for (let at = 0; at < chunk.length && !this.closed; at += PIECE) {
        const piece = chunk.subarray(at, at + PIECE)
        channel.send(piece)
        if (pace()) await wait((piece.length / pace()) * 1000)
        while (channel.bufferedAmount > HIGH_WATER && !this.closed) {
          await Promise.race([wait(1000), new Promise(r => channel.addEventListener('bufferedamountlow', r, {once: true}))])
        }
        if (channel.bufferedAmount <= HIGH_WATER) this.alive()
      }
    }
  }
}

/** Receives chunks. write(index, bytes) stores one, and progress(bytes) tells how much we have in all. */
export class Receiving extends Transfer {
  async answer(sdp, {from, size, write, progress}) {
    this.pc.ondatachannel = ({channel}) => {
      channel.binaryType = 'arraybuffer'
      let index = from
      let chunk = new Uint8Array(Math.min(CHUNK, size - index * CHUNK))
      let filled = 0
      let work = Promise.resolve()
      channel.onclose = () => work.finally(() => this.close(new Error('connection closed')))
      channel.onmessage = ({data}) => {
        this.alive()
        const bytes = new Uint8Array(data)
        if (filled + bytes.length > chunk.length) return this.close(new Error('more data than promised'))
        chunk.set(bytes, filled)
        filled += bytes.length
        progress(index * CHUNK + filled)
        if (filled < chunk.length) return
        const [full, i] = [chunk, index++]
        const last = index * CHUNK >= size
        chunk = new Uint8Array(last ? 0 : Math.min(CHUNK, size - index * CHUNK))
        filled = 0
        work = work.then(async () => {
          if (this.closed) return
          await write(i, full)
          if (last) this.close()
        }).catch(err => this.close(err))
      }
    }
    await this.pc.setRemoteDescription({type: 'offer', sdp})
    await this.pc.setLocalDescription(await this.pc.createAnswer())
    return described(this.pc)
  }
}
