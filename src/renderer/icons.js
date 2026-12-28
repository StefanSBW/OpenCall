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
  leave: svg('<path d="M3.5 14.5c-.8-1.700.1-3.300 1.600-4.100 4.300-2.200 9.500-2.200 13.800 0 1.500.8 2.400 2.400 1.600 4.100l-.4.9-4.300-1.200v-2.600a13 13 0 0 0-7.600 0v2.600l-4.300 1.200z"/>'),
  phone: svg('<path d="M6.200 3.800h2.700l1.500 4-2 1.600a11.500 11.500 0 0 0 6.200 6.200l1.600-2 4 1.500v2.700a2 2 0 0 1-2.200 2A15.800 15.800 0 0 1 4.200 6a2 2 0 0 1 2-2.200z"/>'),
  phoneMissed: svg('<path d="M6.200 3.800h2.700l1.500 4-2 1.600a11.500 11.500 0 0 0 6.200 6.200l1.600-2 4 1.500v2.700a2 2 0 0 1-2.200 2A15.800 15.800 0 0 1 4.200 6a2 2 0 0 1 2-2.200zM15 3.500l5 5M20 3.500l-5 5"/>'),
  addPerson: svg('<circle cx="10" cy="8" r="3.500"/><path d="M3.500 19.500c.6-3.600 3.200-5.500 6.500-5.500s5.900 1.900 6.500 5.500M19 7v6M16 10h6"/>'),
  people: svg('<circle cx="9" cy="8.500" r="3.200"/><path d="M3 19c.5-3.400 2.900-5.200 6-5.200s5.500 1.800 6 5.200M15.500 5.600a3.200 3.200 0 0 1 0 5.800M17.500 14.200c2 .7 3.200 2.300 3.500 4.800"/>'),
  key: svg('<circle cx="8" cy="15.500" r="4"/><path d="M11 12.500l8.500-8.500M16 7.500l3 3"/>'),
  chat: svg('<path d="M4 6.500a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6.500L7 20.500v-4H6a2 2 0 0 1-2-2z"/>'),
  back: svg('<path d="M14.500 5.500L8 12l6.500 6.500"/>'),
  send: svg('<path d="M12 19.500v-15M5.500 11L12 4.500l6.500 6.500"/>'),
  remove: svg('<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7M10.200 10.500v5.500M13.800 10.500v5.500"/>')
}
