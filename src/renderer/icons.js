const svg = body =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const slash = '<path d="M4 4l16 16"/>'
const mic = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>'
const cam = '<rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 11l5.5-3.2v8.4L15.5 13"/>'

export const icons = {
  mic: svg(mic),
  micOff: svg(mic + slash),
  cam: svg(cam),
  camOff: svg(cam + slash),
  screen: svg('<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 13.5v-6M9.5 10L12 7.5l2.5 2.5"/>'),
  settings: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  leave: svg('<path d="M3.5 14.5c-.8-1.700.1-3.300 1.600-4.100 4.300-2.200 9.500-2.200 13.800 0 1.500.8 2.400 2.400 1.600 4.100l-.4.9-4.300-1.200v-2.600a13 13 0 0 0-7.600 0v2.600l-4.300 1.200z"/>')
}
