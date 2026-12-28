// Runs inside Netflix' and Disney+'s own page, because their players ignore or break if the picture is moved from outside.
// It only reads the time and presses play, pause and jump. The copy protection is not touched.
(() => {
  const netflix = () => {
    const videoPlayer = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer
    // Others are the previews on the front page.
    const id = videoPlayer?.getAllPlayerSessionIds?.().find(i => String(i).startsWith('watch'))
    const player = id && videoPlayer.getVideoPlayerBySessionId(id)
    if (!player) return null
    return {pos: () => player.getCurrentTime() / 1000, duration: () => player.getDuration() / 1000, seek: s => player.seek(Math.round(s * 1000)), play: () => player.play(), pause: () => player.pause()}
  }

  const deepFind = (root, selector) => {
    const found = root.querySelector(selector)
    if (found) return found
    for (const el of root.querySelectorAll('*')) {
      const inside = el.shadowRoot && deepFind(el.shadowRoot, selector)
      if (inside) return inside
    }
    return null
  }
  const usable = p => typeof p?.seek === 'function' && p.timeline?.info?.playheadPositionMs !== undefined
  /** Disney+ keeps its player on its own element, or in some versions only in the page's inner structure. */
  const disneyPlayer = () => {
    const el = deepFind(document, 'disney-web-player')
    if (usable(el?.mediaPlayer)) return el.mediaPlayer
    const video = deepFind(document, 'video')
    const key = video && Object.keys(video).find(k => k.startsWith('__reactFiber$'))
    for (let node = key && video[key], i = 0; node && i < 40; node = node.return, i++) {
      for (const value of Object.values(node.memoizedProps ?? {})) {
        if (usable(value)) return value
        if (usable(value?.mediaPlayer)) return value.mediaPlayer
      }
    }
    return null
  }
  let known = null
  const disney = () => {
    if (!known?.el?.isConnected) {
      const player = disneyPlayer()
      known = player && {player, el: deepFind(document, 'video') ?? document.body}
    }
    if (!known) return null
    const {player} = known
    const {info} = player.timeline
    const end = info.playableRangeEndMs ?? info.durationMs ?? info.programDurationMs
    return {pos: () => info.playheadPositionMs / 1000, duration: () => (end > 0 ? end / 1000 : 0), seek: s => player.seek(Math.round(s * 1000)), play: () => player.play?.(), pause: () => player.pause?.()}
  }

  const find = location.hostname === 'www.netflix.com' ? netflix : disney
  document.addEventListener('opencall-ask', e => {
    let answer = null
    try {
      const player = find()
      const {act, value} = JSON.parse(e.detail)
      if (player && act !== 'read') player[act](value)
      answer = player && {pos: player.pos(), duration: player.duration()}
    } catch (err) {
      console.warn('OpenCall', err)
    }
    document.dispatchEvent(new CustomEvent('opencall-answer', {detail: JSON.stringify(answer)}))
  })
})()
