const SHARE = 0.9 // how much of the measured line to use, so there is always a little to spare
const RAISE = 1.15
const RAISE_EVERY = 5
const WAIT = 10
const WAIT_MOST = 120

/**
 * Finds a bitrate that the line can hold. Left alone, WebRTC sends more and more until the line is full, drops far back
 * and starts over, many times a minute. This stays below where that happened, and only tries for more now and then, more
 * rarely each time it turns out to be too much.
 */
export class RateKeeper {
  rate = Infinity
  #sent = 0 // the most we have sent in one of the last seconds
  #wait = WAIT
  #raiseAt = 0
  #raised = false

  /**
   * `estimate` is what WebRTC thinks the line can carry and `sent` what we sent in the last second, in bits per second.
   * `now` is in seconds. Returns the rate to keep.
   */
  next({estimate, sent}, now) {
    if (!(estimate > 0)) return this.rate
    const safe = estimate * SHARE
    const most = Math.max(sent, this.#sent)
    this.#sent = sent
    // The estimate also goes up and down while there is plenty of room. The line is only full when it can't carry what we
    // have just sent.
    if (estimate < most && safe < this.rate) {
      if (this.#raised) this.#wait = Math.min(WAIT_MOST, this.#wait * 2)
      this.#raised = false
      this.rate = safe
      this.#raiseAt = now + this.#wait
    } else if (now >= this.#raiseAt && safe > this.rate * 1.05) {
      this.rate = Math.min(safe, this.rate * RAISE)
      this.#raised = true
      this.#raiseAt = now + RAISE_EVERY
    }
    return this.rate
  }
}

const BEHIND = 0.85 // fewer than this of the frames sent means that it can't keep up
const PATIENCE = 3
const SETTLE = 3
const TRY_AGAIN = 30
const TRY_AGAIN_MOST = 600
const TRY_ANYWAY = 180
const BETTER = 1.4 // so much more room than when it went wrong is worth a try

/**
 * Picks one of a few fixed steps, from the best to the lightest, when the line or the PC can't keep up. A picture that
 * runs evenly at a lower step is better than one that keeps changing.
 */
export class StepKeeper {
  step = 0
  #steps
  #behind = 0
  #failedAt = [] // step → the room there was when it couldn't be kept
  #quietUntil = 0
  #tryAt = Infinity
  #wait = TRY_AGAIN
  #tried = -Infinity

  constructor(steps) {
    this.#steps = steps
  }

  /** `wanted` is how many frames there were to send in the last second, and `sent` how many were. `room` is the bitrate there is. */
  next({wanted, sent, room}, now) {
    if (now < this.#quietUntil) return this.step
    // With almost nothing to send there is nothing to learn.
    this.#behind = wanted >= 5 && sent < wanted * BEHIND ? this.#behind + 1 : 0
    if (this.#behind >= PATIENCE && this.step < this.#steps - 1) {
      // The better step was tried a moment ago and didn't last.
      this.#wait = now - this.#tried < TRY_AGAIN ? Math.min(TRY_AGAIN_MOST, this.#wait * 2) : this.#wait
      this.#failedAt[this.step] = room
      this.#move(1, now)
      this.#tryAt = now + this.#wait
    } else if (this.step && !this.#behind && now >= this.#tryAt && this.#worthIt(room, now)) {
      this.#tried = now
      this.#move(-1, now)
      this.#tryAt = now + this.#wait
    }
    return this.step
  }

  // When the line was the reason, only a better line helps. The PC may also have been busy, so try now and then anyway.
  #worthIt(room, now) {
    return room > this.#failedAt[this.step - 1] * BETTER || now >= this.#tryAt + TRY_ANYWAY
  }

  #move(by, now) {
    this.step += by
    this.#behind = 0
    this.#quietUntil = now + SETTLE
  }
}
