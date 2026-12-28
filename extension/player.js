// Finds the film on a streaming service's page, tells OpenCall how far it is, and does what OpenCall asks.
(() => {
  // These have players of their own that must be asked instead of the picture, see page.js.
  const OWN_PLAYER = ['www.netflix.com', 'www.disneyplus.com'].includes(location.hostname)

  const videos = root => {
    const found = [...root.querySelectorAll('video')]
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) found.push(...videos(el.shadowRoot))
    return found
  }
  const area = v => {
    const {width, height} = v.getBoundingClientRect()
    return width * height
  }
  let video = null
  let looked = 0
  /** The largest picture that has something in it. Adverts and previews are usually smaller. */
  const findVideo = () => {
    if (video?.isConnected && area(video) > 0 && performance.now() - looked < 5000) return video
    looked = performance.now()
    return (video = videos(document).filter(v => v.readyState > 0 && area(v) > 40_000).sort((a, b) => area(b) - area(a))[0] ?? null)
  }

  /** Asks the page's own player. The answer comes before dispatchEvent returns. */
  const ask = (act, value) => {
    let answer = null
    const listen = e => (answer = JSON.parse(e.detail))
    document.addEventListener('opencall-answer', listen)
    document.dispatchEvent(new CustomEvent('opencall-ask', {detail: JSON.stringify({act, value})}))
    document.removeEventListener('opencall-answer', listen)
    return answer
  }

  const read = () => {
    const v = findVideo()
    if (!v) return null
    const own = OWN_PLAYER ? ask('read') : null
    if (OWN_PLAYER && !own) return null
    return {
      pos: own ? own.pos : v.currentTime,
      duration: own?.duration || (Number.isFinite(v.duration) ? v.duration : 0),
      playing: !v.paused && !v.ended,
      buffering: !v.paused && !v.ended && v.readyState < 3,
      ended: v.ended
    }
  }

  const act = async ({act, pos, url}) => {
    if (act === 'open') return void location.assign(url)
    const v = findVideo()
    if (!v) return
    if (act === 'seek') return OWN_PLAYER ? ask('seek', pos) : (v.currentTime = pos)
    if (OWN_PLAYER) ask(act)
    if (act === 'pause') return v.pause()
    await v.play().catch(() => {}) // the browser may want a click first, and OpenCall says so
  }

  let port = null
  let timer = null
  const connect = () => {
    if (!chrome.runtime?.id) return clearInterval(timer) // the extension has been updated or removed
    port = chrome.runtime.connect({name: 'player'})
    port.onMessage.addListener(act)
    port.onDisconnect.addListener(() => {
      port = null
      setTimeout(connect, 1000)
    })
  }
  connect()
  const title = () => (navigator.mediaSession?.metadata?.title || document.title).trim().slice(0, 200)
  const tell = () => port?.postMessage({url: location.href, title: title(), state: read()})
  timer = setInterval(tell, 400)
  for (const type of ['play', 'pause', 'seeked', 'waiting', 'playing']) document.addEventListener(type, tell, true)
})()
