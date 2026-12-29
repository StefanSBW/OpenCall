/** How WebRTC, which carries sound and picture, is set up. Must be called before the app is ready. */
exports.setUpWebRtc = app => {
  // Room members get each other's real local addresses, so calls inside one home network connect directly.
  // Addresses are encrypted with the room code before they reach a public relay.
  app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns')
  // WebRTC tests the line every five seconds when a picture doesn't fill it. The test often comes out far too low, and the
  // bitrate then drops at once and takes several seconds to climb back. Without it the bitrate just climbs evenly.
  app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-Bwe-ProbingConfiguration/alr_interval:3600s/')
}
