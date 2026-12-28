import {Gate, loudnessOf, soften} from './gate.js'

const FRAME = 480 // RNNoise works on 10 ms at 48 kHz

/** RNNoise in WebAssembly. Samples are scaled to 16-bit, which is what it was trained on. */
class Denoiser {
  #x
  #state
  #in
  #out
  constructor(module) {
    const fail = () => {
      throw new Error('rnnoise stopped')
    }
    const {exports} = new WebAssembly.Instance(module, {env: {__assert_fail: fail, emscripten_resize_heap: () => 0}, wasi_snapshot_preview1: {fd_write: () => 0}})
    this.#x = exports
    exports.emscripten_stack_init()
    exports.__wasm_call_ctors()
    this.#state = exports.rnnoise_create(0)
    this.#in = exports.malloc(FRAME * 4) / 4
    this.#out = exports.malloc(FRAME * 4) / 4
  }
  run(frame) {
    const heap = new Float32Array(this.#x.memory.buffer)
    for (let i = 0; i < FRAME; i++) heap[this.#in + i] = frame[i] * 32768
    this.#x.rnnoise_process_frame(this.#state, this.#out * 4, this.#in * 4)
    for (let i = 0; i < FRAME; i++) frame[i] = heap[this.#out + i] / 32768
  }
}

/** Our own microphone on its way to the others: noise is removed, then quiet is cut, then the volume is set. */
class Voice extends AudioWorkletProcessor {
  #denoiser = null
  #gate = new Gate()
  #gain = 1
  #frame = new Float32Array(FRAME)
  #filled = 0
  #ready = new Float32Array(FRAME * 2) // finished samples waiting to be played
  #waiting = 0
  #level = 0 // the loudest since we last told, as the gate hears it
  #sent = 0 // and as the others hear it
  #frames = 0

  constructor({processorOptions: {module, gain, gate}}) {
    super()
    if (module) this.#denoiser = new Denoiser(module)
    this.#set({gain, gate})
    this.port.onmessage = ({data}) => this.#set(data)
  }

  #set({gain, gate}) {
    if (gain !== undefined) this.#gain = gain
    if (gate !== undefined) this.#gate.threshold = gate
  }

  #finish() {
    const frame = this.#frame
    this.#denoiser?.run(frame)
    this.#level = Math.max(this.#level, this.#gate.run(frame))
    for (let i = 0; i < FRAME; i++) frame[i] = soften(frame[i] * this.#gain)
    this.#sent = Math.max(this.#sent, loudnessOf(frame))
    this.#ready.set(frame, this.#waiting)
    this.#waiting += FRAME
    this.#filled = 0
    if (++this.#frames % 5) return
    this.port.postMessage({level: this.#level, sent: this.#sent})
    this.#level = this.#sent = 0
  }

  process([[input]], [outputs]) {
    const size = outputs[0].length
    for (let i = 0; i < size; i++) {
      this.#frame[this.#filled++] = input ? input[i] : 0
      if (this.#filled === FRAME) this.#finish()
    }
    if (this.#waiting >= size) {
      for (const output of outputs) output.set(this.#ready.subarray(0, size))
      this.#ready.copyWithin(0, size, this.#waiting)
      this.#waiting -= size
    }
    return true
  }
}
registerProcessor('voice', Voice)
