const HOLD = 30 // frames of 10 ms that the gate stays open after the last sound, so word endings survive

/** How loud some samples are on average, from 0 to 1. */
export const loudnessOf = frame => {
  let sum = 0
  for (const x of frame) sum += x * x
  return Math.sqrt(sum / frame.length)
}
export const toDb = loudness => 20 * Math.log10(loudness + 1e-9)

/** Closes for sounds quieter than the threshold (in dB, or null to always stay open). */
export class Gate {
  threshold = null
  open = true
  #left = 0
  #volume = 1

  /** Changes the samples in place, and returns how loud they were, from 0 to 1. */
  run(frame) {
    const loudness = loudnessOf(frame)
    if (this.threshold === null || toDb(loudness) >= this.threshold) this.#left = HOLD
    else this.#left--
    this.open = this.#left > 0
    // Opens within this frame and closes over about 60 ms, so neither can be heard as a click.
    const target = this.open ? 1 : 0
    const step = this.open ? 1 / 120 : -1 / 2880
    for (let i = 0; i < frame.length; i++) {
      if (this.#volume !== target) this.#volume = Math.min(1, Math.max(0, this.#volume + step))
      frame[i] *= this.#volume
    }
    return loudness
  }
}

/** Leaves ordinary levels alone and bends loud peaks instead of cutting them off. */
export const soften = x => {
  const size = Math.abs(x)
  return size <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((size - 0.8) / 0.2))
}
