const payloadsFor = (sdp, codec) =>
  [...sdp.matchAll(/^a=rtpmap:(\d+) ([^/\r\n]+)/gm)].filter(m => codec.test(m[2])).map(m => m[1])

const setFmtp = (sdp, payload, params) => {
  const line = new RegExp(`^a=fmtp:${payload} (.*?)(\\r?)$`, 'gm')
  const add = Object.entries(params).map(([k, v]) => `${k}=${v}`).join(';')
  if (line.test(sdp)) {
    return sdp.replace(line, (_m, old, cr) => {
      const kept = old.split(';').map(p => p.trim()).filter(p => p && !(p.split('=')[0] in params))
      return `a=fmtp:${payload} ${[...kept, add].join(';')}${cr}`
    })
  }
  return sdp.replace(new RegExp(`^(a=rtpmap:${payload} .*?)(\\r?)$`, 'gm'), `$1$2\na=fmtp:${payload} ${add}$2`)
}

/** WebRTC defaults to low-bitrate mono Opus. Ask for full-band stereo; each sender's own limit is set in link.js. */
export const highQualityAudio = (sdp, bitrate) =>
  payloadsFor(sdp, /^opus$/i).reduce(
    (out, p) => setFmtp(out, p, {stereo: 1, 'sprop-stereo': 1, maxaveragebitrate: bitrate, maxplaybackrate: 48000, useinbandfec: 1, usedtx: 0}),
    sdp
  )

/** Start video near its real quality instead of climbing from 300 kbit/s. */
export const fastVideoStart = (sdp, kbps) =>
  payloadsFor(sdp, /^(H264|H265|VP8|VP9|AV1)$/i).reduce(
    (out, p) => setFmtp(out, p, {'x-google-start-bitrate': kbps}),
    sdp
  )

const h264Rank = fmtp => {
  if (!/packetization-mode=1/.test(fmtp)) return 9
  const profile = /profile-level-id=(..)/i.exec(fmtp)?.[1].toLowerCase()
  return {64: 0, '4d': 1, 42: 2}[profile] ?? 3
}

/** Sends every bit of speech twice, a moment apart, so a lost packet can't be heard. Costs little next to video. */
export const preferRed = codecs => [...codecs].sort((a, b) => /\/red$/i.test(b.mimeType) - /\/red$/i.test(a.mimeType))

/** H.264 first, because almost every Windows PC encodes it on the graphics card. The rest stay as fallbacks. */
export const preferH264 = codecs => {
  const rank = c => (/h264/i.test(c.mimeType) ? h264Rank(c.sdpFmtpLine ?? '') : 10)
  return codecs.map((c, i) => [c, i]).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([c]) => c)
}
