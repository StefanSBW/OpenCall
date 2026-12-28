const SMALL = {scale: 3, bitrate: 1_000_000, fps: 24}
const LEAST = 150_000

/**
 * What to send to each person, when `demands` is what they are looking at: [{cam: 'full' | 'small' | 'none', screen: boolean}].
 * `limits` is {cam, screen}, the best quality of what we send now, or null for what is off. `budget` is the most we may upload
 * in all, in bits per second, or 0. Returns [{cam, screen}] with {active, bitrate, scale, fps} for each.
 */
export const splitUpload = (demands, limits, budget = 0) => {
  const wanted = demands.map(({cam, screen}) => ({
    cam: !limits.cam || cam === 'none' ? null : cam === 'small' ? {...limits.cam, ...SMALL, bitrate: Math.min(SMALL.bitrate, limits.cam.bitrate)} : {scale: 1, ...limits.cam},
    screen: limits.screen && screen ? {scale: 1, ...limits.screen} : null
  }))
  const all = wanted.flatMap(w => [w.cam, w.screen]).filter(Boolean)
  const total = all.reduce((sum, w) => sum + w.bitrate, 0)
  const part = budget && total > budget ? budget / total : 1
  const shape = w => (w ? {active: true, scale: w.scale, fps: w.fps, bitrate: Math.max(LEAST, Math.round(w.bitrate * part))} : {active: false})
  return wanted.map(({cam, screen}) => ({cam: shape(cam), screen: shape(screen)}))
}

export const cleanDemand = raw => ({cam: ['small', 'none'].includes(raw?.cam) ? raw.cam : 'full', screen: raw?.screen !== false})
