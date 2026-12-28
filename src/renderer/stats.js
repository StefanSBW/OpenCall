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
