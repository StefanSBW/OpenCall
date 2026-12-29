const svg = body =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const slash = '<path d="M4 4l16 16"/>'
const mic = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>'
const cam = '<rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 11l5.5-3.2v8.4L15.5 13"/>'

const phones = '<path d="M4 17v-4.500a8 8 0 0 1 16 0V17"/><rect x="3.500" y="14" width="4" height="6.500" rx="1.500"/><rect x="16.500" y="14" width="4" height="6.500" rx="1.500"/>'
const eye = '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>'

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
  remove: svg('<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7M10.200 10.500v5.500M13.800 10.500v5.500"/>'),
  attach: svg('<path d="M19.500 11.500l-7.600 7.600a4.700 4.700 0 0 1-6.600-6.600l8-8a3.100 3.100 0 0 1 4.400 4.400l-7.900 7.900a1.500 1.500 0 0 1-2.200-2.200l7.200-7.200"/>'),
  file: svg('<path d="M13.500 3.500H7a1.500 1.500 0 0 0-1.500 1.500v14A1.500 1.500 0 0 0 7 20.500h10a1.500 1.500 0 0 0 1.500-1.500V8.500zM13.500 3.500v5h5"/>'),
  shared: svg('<path d="M3.500 7a1.500 1.500 0 0 1 1.500-1.500h4l2 2.500h8A1.500 1.500 0 0 1 20.500 9.500v8.500a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 18zM12 16.500v-5M9.800 13.500l2.200-2.200 2.200 2.200"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  headphones: svg(phones),
  headphonesOff: svg(phones + slash),
  watch: svg('<rect x="3" y="5" width="18" height="13" rx="2.500"/><path d="M10 8.800l5 2.700-5 2.700zM8.500 21h7"/>'),
  reply: svg('<path d="M9.500 6L4.500 11l5 5M5 11h8.500a6 6 0 0 1 6 6v1.500"/>'),
  smile: svg('<circle cx="12" cy="12" r="8.500"/><path d="M8.500 14.200c.8 1.300 2 2 3.500 2s2.700-.7 3.500-2M9.200 9.500v.6M14.800 9.500v.6"/>'),
  gif: svg('<rect x="2.500" y="5" width="19" height="14" rx="3"/><path d="M9.700 10.200a2.300 2.300 0 1 0 .3 2.300H8.400M13 9.500v5M16 14.500v-5h2.700M16 12.200h2.200" stroke-width="1.500"/>'),
  edit: svg('<path d="M4.500 19.500l1-4L16 5a2.100 2.100 0 0 1 3 3L8.500 18.500zM14 7l3 3"/>'),
  more: svg('<path d="M5.500 12h.01M12 12h.01M18.500 12h.01" stroke-width="3"/>'),
  search: svg('<circle cx="10.500" cy="10.500" r="6"/><path d="M15 15l5 5"/>'),
  bellOff: svg('<path d="M7 10a5 5 0 0 1 10 0c0 4 1.500 5.500 2 6.500H5c.5-1 2-2.500 2-6.500M10.500 19.500h3M4 4l16 16"/>'),
  signal: svg('<path d="M5 19v-3M10 19v-6M15 19v-9M20 19V6"/>'),
  popOut: svg('<path d="M11 5H5.500A1.500 1.500 0 0 0 4 6.500v11A1.500 1.500 0 0 0 5.500 19h13a1.500 1.500 0 0 0 1.500-1.500V13"/><rect x="12.500" y="4" width="8.500" height="6" rx="1"/>'),
  full: svg('<path d="M4.500 9V4.500H9M15 4.500h4.500V9M19.500 15v4.500H15M9 19.500H4.500V15"/>'),
  eye: svg(eye),
  eyeOff: svg(eye + slash),
  copy: svg('<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'),
  turn: svg('<path d="M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.500 3.500v4.500H15"/>'),
  down: svg('<path d="M5.500 9.500L12 16l6.500-6.500"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  play: svg('<path d="M8 5.500l10.500 6.500L8 18.500z"/>'),
  pause: svg('<path d="M9 5.500v13M15 5.500v13" stroke-width="3"/>')
}
