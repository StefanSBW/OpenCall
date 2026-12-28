/** Describes a received video, e.g. "2560×1440, 60 fps, 18,2 Mbit/s". `memory` remembers the previous reading. */
export const readVideoStats = (report, trackId, memory) => {
  for (const s of report.values()) {
    if (s.type !== 'inbound-rtp' || s.kind !== 'video' || s.trackIdentifier !== trackId) continue
    const {bytes = s.bytesReceived, time = s.timestamp} = memory
    memory.bytes = s.bytesReceived
    memory.time = s.timestamp
    if (!s.frameWidth || s.timestamp <= time) return ''
    const mbit = (((s.bytesReceived - bytes) * 8) / (s.timestamp - time) / 1000).toFixed(1).replace('.', ',')
    return `${s.frameWidth}×${s.frameHeight}, ${Math.round(s.framesPerSecond ?? 0)} fps, ${mbit} Mbit/s`
  }
  return ''
}

/**
 * How good the direct connection to one person is: {ping, loss, level}, with ping in ms, loss as lost packets in percent
 * and level 'good', 'fair' or 'poor'. `memory` remembers the previous reading.
 */
export const readLinkStats = (report, memory) => {
  let ping = null
  let lost = 0
  let received = 0
  for (const s of report.values()) {
    if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime !== undefined) ping = Math.round(s.currentRoundTripTime * 1000)
    if (s.type === 'inbound-rtp') {
      lost += s.packetsLost ?? 0
      received += s.packetsReceived ?? 0
    }
  }
  const newLost = Math.max(0, lost - (memory.lost ?? lost))
  const newReceived = Math.max(0, received - (memory.received ?? received))
  Object.assign(memory, {lost, received})
  const now = newLost + newReceived ? (newLost / (newLost + newReceived)) * 100 : 0
  // Smoothed, so a single bad second doesn't raise the alarm.
  memory.loss = (memory.loss ?? 0) * 0.7 + now * 0.3
  const loss = Math.round(memory.loss * 10) / 10
  const level = loss > 6 || ping > 350 ? 'poor' : loss > 2 || ping > 180 ? 'fair' : 'good'
  return {ping, loss, level}
}
