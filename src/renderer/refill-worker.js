// Runs beside the page, so that drawing the page can't disturb the pace.
onmessage = async ({data: {readable, writable, fps}}) => {
  const gap = 1000 / fps
  const reader = readable.getReader()
  const writer = writable.getWriter()
  let last = null // a copy of the newest frame
  let at = 0 // when we sent one
  let stamp = 0 // its time in microseconds
  let timer = 0
  let done = false

  const end = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    last?.close()
    last = null
    writer.close().catch(() => {})
    reader.cancel().catch(() => {})
  }
  const send = frame => {
    at = performance.now()
    stamp = frame.timestamp
    // Better to skip one than to let them queue up.
    if (writer.desiredSize > 0) writer.write(frame).catch(end)
    else frame.close()
  }
  const wait = ms => {
    clearTimeout(timer)
    timer = setTimeout(repeat, ms)
  }
  const repeat = () => {
    if (done || !last) return
    const late = performance.now() - at
    send(new VideoFrame(last, {timestamp: Math.round(stamp + late * 1000)}))
    wait(gap - (late % gap) / 2)
  }

  writer.closed.catch(() => {}).then(end)
  try {
    for (;;) {
      const {value: frame, done: over} = await reader.read()
      if (over || done) {
        frame?.close()
        break
      }
      last?.close()
      last = new VideoFrame(frame, {timestamp: Math.max(frame.timestamp, stamp + 1)})
      frame.close()
      send(last.clone())
      wait(gap * 1.5) // a new one is expected before that
    }
  } catch (err) {
    console.warn('refill', err)
  }
  end()
}
