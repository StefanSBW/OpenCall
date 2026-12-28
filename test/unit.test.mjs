import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newRoomCode, parseRoomCode, roomIdFor} from '../src/renderer/room-code.js'
import {fastVideoStart, highQualityAudio, preferH264} from '../src/renderer/sdp.js'

const SDP = [
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 9',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:9 G722/8000',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97 103',
  'a=rtpmap:96 VP8/90000',
  'a=rtpmap:97 rtx/90000',
  'a=fmtp:97 apt=96',
  'a=rtpmap:103 H264/90000',
  'a=fmtp:103 packetization-mode=1;profile-level-id=42e01f',
  ''
].join('\r\n')

test('room codes round-trip and bad ones are refused', () => {
  for (let i = 0; i < 50; i++) {
    const code = newRoomCode()
    assert.equal(parseRoomCode(code), code)
    assert.equal(parseRoomCode(` ${code.toUpperCase().replaceAll('-', '')} `), code)
  }
  assert.equal(parseRoomCode('abcd-efgh'), null)
  assert.equal(parseRoomCode('0000-0000-0000-0000'), null)
})

test('the public room id does not contain the code', async () => {
  const code = newRoomCode()
  const id = await roomIdFor(code)
  assert.match(id, /^[0-9a-f]{40}$/)
  assert.equal(id, await roomIdFor(code))
  assert.notEqual(id, await roomIdFor(newRoomCode()))
})

test('opus becomes high-bitrate stereo without duplicate settings', () => {
  const once = highQualityAudio(SDP, 256000)
  const line = /^a=fmtp:111 (.*)$/m.exec(once)[1].trim()
  for (const p of ['minptime=10', 'stereo=1', 'maxaveragebitrate=256000']) assert.ok(line.split(';').includes(p), p)
  assert.equal(line.match(/useinbandfec/g).length, 1)
  assert.equal(highQualityAudio(once, 256000), once)
  assert.ok(once.split('\n').slice(0, -1).every(l => l.endsWith('\r')))
})

test('start bitrate is added to video codecs only', () => {
  const out = fastVideoStart(SDP, 4000)
  assert.match(out, /a=rtpmap:96 VP8\/90000\r\na=fmtp:96 x-google-start-bitrate=4000\r\n/)
  assert.match(out, /a=fmtp:103 .*;x-google-start-bitrate=4000\r\n/)
  assert.match(out, /a=fmtp:97 apt=96\r\n/)
})

test('H.264 comes first and no codec is lost', () => {
  const codecs = [
    {mimeType: 'video/VP8'},
    {mimeType: 'video/rtx'},
    {mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=0;profile-level-id=42e01f'},
    {mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1;profile-level-id=42e01f'},
    {mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1;profile-level-id=640034'}
  ]
  assert.deepEqual(preferH264(codecs), [codecs[4], codecs[3], codecs[2], codecs[0], codecs[1]])
})
