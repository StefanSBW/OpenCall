/**
 * Streaming services that can be watched together through the browser extension. `watch` finds the part of the address that
 * says which film or episode it is. The same list is in extension/manifest.json; test/watch.test.mjs checks that they agree.
 */
export const SITES = [
  {id: 'netflix', name: 'Netflix', hosts: ['www.netflix.com'], watch: /^\/(?:[a-z-]{2,5}\/)?watch\/(\d+)/},
  {id: 'disney', name: 'Disney+', hosts: ['www.disneyplus.com'], watch: /^\/(?:[\w-]+\/)?play\/([\w-]+)/},
  {id: 'hbo', name: 'HBO Max', hosts: ['www.hbomax.com', 'play.hbomax.com', 'play.max.com'], watch: /\/video\/watch\/([\w-]+(?:\/[\w-]+)?)/},
  {id: 'prime', name: 'Prime Video', hosts: ['www.primevideo.com'], watch: /\/(?:detail|gp\/video\/detail)\/([\w.-]+)/},
  {id: 'viaplay', name: 'Viaplay', hosts: ['viaplay.dk', 'www.viaplay.dk', 'viaplay.com', 'www.viaplay.com'], watch: /^\/(?:[a-z-]{2,5}\/)?(?:player|film|serier|series|movies|sport|programmer)\/(.+)/},
  {id: 'tv2', name: 'TV 2 Play', hosts: ['play.tv2.dk'], watch: /^\/(?:afspil|watch|programmer|serier|film|play)\/(.+)/},
  {id: 'dr', name: 'DRTV', hosts: ['www.dr.dk'], watch: /^\/drtv\/(?:se|program|episode|kanal)\/([\w-]+)/},
  {id: 'sky', name: 'SkyShowtime', hosts: ['www.skyshowtime.com'], watch: /^\/(?:[a-z-]{2,5}\/)?watch\/(.+)/},
  {id: 'youtube', name: 'YouTube', hosts: ['www.youtube.com'], watch: /^\/watch$/}
]

/** What an address shows: {site, key, url}, where key is the same for everyone who watches the same thing. Null for anything else. */
export const matchSite = text => {
  if (typeof text !== 'string' || text.length > 2000 || !URL.canParse(text)) return null
  const url = new URL(text)
  const site = SITES.find(s => s.hosts.includes(url.hostname))
  if (!site || url.protocol !== 'https:' || url.port || url.username) return null
  const found = site.watch.exec(url.pathname)
  if (!found) return null
  const video = site.id === 'youtube' ? youtubeId(text) : found[1].replace(/\/$/, '')
  if (!video) return null
  // Only what is needed to find it again. The rest of an address can hold things about the person who copied it.
  const clean = `https://${url.hostname}${url.pathname}${site.id === 'youtube' ? `?v=${video}` : ''}`
  return {site: site.id, name: site.name, key: `${site.id}/${video}`, url: clean}
}

const VIDEO = /^[\w-]{11}$/
/** The video in a YouTube address, or null. */
export const youtubeId = text => {
  if (typeof text !== 'string' || !URL.canParse(text.trim())) return null
  const {hostname, pathname, searchParams} = new URL(text.trim())
  const host = hostname.replace(/^(www|m|music)\./, '')
  const id =
    host === 'youtu.be' ? pathname.slice(1)
    : host === 'youtube.com' || host === 'youtube-nocookie.com' ? (searchParams.get('v') ?? /^\/(?:shorts|live|embed)\/([^/]+)/.exec(pathname)?.[1])
    : null
  return id && VIDEO.test(id) ? id : null
}
export const isVideoId = id => typeof id === 'string' && VIDEO.test(id)
