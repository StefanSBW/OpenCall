// Being the one who watches a shared screen: stopping and starting again, and enlarging a wide film to fill a wide screen.
import assert from 'node:assert/strict'
import {pause, shot, until, withApps} from './apps.mjs'
import {meetInRoom} from './helpers.mjs'

await withApps(async ({launch}) => {
  const [anna, bo] = await Promise.all([launch('Anna'), launch('Bo')])
  const {page} = anna
  // Bo's screen is 16:9 and shows a film in 21:9: red with a green edge, and black above and below. It also has a tone.
  await bo.page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = Object.assign(document.createElement('canvas'), {width: 1280, height: 720})
      const g = canvas.getContext('2d')
      const high = Math.round(1280 / 2.39)
      let n = 0
      setInterval(() => {
        g.fillStyle = '#000'
        g.fillRect(0, 0, 1280, 720)
        g.fillStyle = '#0c0'
        g.fillRect(0, (720 - high) / 2, 1280, high)
        g.fillStyle = `rgb(${180 + (n++ % 2)} 0 0)`
        g.fillRect(20, (720 - high) / 2 + 20, 1240, high - 40)
      }, 33)
      const context = new AudioContext()
      const out = context.createMediaStreamDestination()
      const tone = context.createOscillator()
      tone.connect(out)
      tone.start()
      return new MediaStream([...canvas.captureStream(30).getTracks(), ...out.stream.getTracks()])
    }
    // So the test can see what is really sent.
    window.sent = async () => {
      const all = (await Promise.all(window.connections.map(async c => [...(await c.getStats()).values()]))).flat()
      const of = kind => all.filter(s => s.type === 'outbound-rtp' && s.kind === kind).reduce((sum, s) => sum + s.packetsSent, 0)
      return {audio: of('audio'), video: of('video')}
    }
  })
  await bo.page.evaluate(() => {
    window.connections = []
    const Real = RTCPeerConnection
    window.RTCPeerConnection = class extends Real {
      constructor(...args) {
        super(...args)
        window.connections.push(this)
      }
    }
  })
  /** Packets a second of each kind from Bo. Bo's microphone always sends 50 or so. */
  const rate = async () => {
    const a = await bo.page.evaluate(() => window.sent())
    await pause(1000)
    const b = await bo.page.evaluate(() => window.sent())
    return {audio: b.audio - a.audio, video: b.video - a.video}
  }

  await meetInRoom(anna, bo)
  await page.waitForSelector('.peer.person')
  await bo.page.click('#toggle-screen')
  await bo.page.setChecked('#share-audio', true)
  await bo.page.locator('#share:enabled').click()
  await until('Anna sees the screen', () => page.evaluate(() => document.querySelector('#stage .screen video')?.videoWidth === 1280))
  const before = await rate()
  console.log('     sent while watching:', before)
  const watching = text => bo.page.locator('.self.screen', {hasText: text}).count().then(n => n === 1)
  await until('Bo can see that Anna is watching', () => watching('1 ser med'))

  // ---------- Stopping ----------
  const screen = page.locator('.tile.screen')
  const stop = page.locator('.screen [title^="Stop med at se"]')
  await screen.hover()
  await shot(anna, 'v1-watching')
  await stop.click()
  await until('Anna can stop watching', async () => (await page.locator('#stage .tile').count()) === 0 && (await screen.textContent()).includes('Du ser ikke med'))
  await until('Bo can see that too', () => watching('0 ser med'))
  await until('Bo sends neither picture nor sound of it', async () => {
    const now = await rate()
    return (now.video === 0 && now.audio < before.audio - 25) || now
  })
  await shot(anna, 'v2-stopped')
  await page.click('.watch-again')
  await until('Anna can watch again', () => page.evaluate(() => document.querySelector('#stage .screen video')?.srcObject !== null && !document.querySelector('#stage .screen video').hidden))
  await until('with picture and sound', async () => {
    const now = await rate()
    return (now.video > 0 && now.audio > before.audio - 15) || now
  })

  // ---------- Enlarging ----------
  const size = (width, height) => anna.app.evaluate(({BrowserWindow}, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [width, height])
  const zoom = page.locator('.screen button[title^="Zoom ind"]')
  await size(800, 900)
  await page.click('#toggle-panel')
  await until('there is nothing to gain in a tall window', async () => !(await zoom.isVisible()))
  await size(1720, 720)
  await screen.hover()
  await page.click('.screen [title="Fuld skærm"]')
  await until('it fills the screen', () => page.evaluate(() => document.fullscreenElement?.clientWidth === innerWidth))
  console.log('     full screen is', await page.evaluate(() => `${innerWidth}×${innerHeight}`))
  /** The colour at a place in the window, from 0 to 1 each way. */
  const colour = async (x, y) => {
    const png = (await page.screenshot()).toString('base64')
    return page.evaluate(async ([png, x, y]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))]))
      const g = new OffscreenCanvas(image.width, image.height).getContext('2d')
      g.drawImage(image, 0, 0)
      const [r, gr] = g.getImageData(Math.min(image.width - 1, x * image.width), Math.min(image.height - 1, y * image.height), 1, 1).data
      return r > 120 ? 'red' : gr > 120 ? 'green' : 'black'
    }, [png, x, y])
  }
  await page.mouse.move(500, 300)
  await shot(anna, 'v3-full')
  assert.equal(await colour(0.005, 0.5), 'black')
  assert.equal(await colour(0.5, 0.03), 'black')
  await zoom.click()
  await shot(anna, 'v4-zoomed')
  await until('the buttons go away in full screen', () => page.evaluate(() => document.fullscreenElement.classList.contains('idle') && getComputedStyle(document.querySelector('.screen .extras')).opacity === '0'))
  await shot(anna, 'v5-zoomed-idle')
  for (const [x, y] of [[0.005, 0.5], [0.995, 0.5], [0.5, 0.01], [0.5, 0.985]]) assert.equal(await colour(x, y), 'green', `the edge of the film is at ${x}, ${y}`)
  console.log('ok   the film fills the screen, and all of it is there')
  await page.mouse.move(600, 320)
  await until('and come back with the mouse', () => page.evaluate(() => !document.fullscreenElement.classList.contains('idle')))
  await page.click('.screen [title="Vis hele billedet"]')
  assert.equal(await colour(0.005, 0.5), 'black')
  await stop.click()
  await until('stopping also leaves full screen', () => page.evaluate(() => !document.fullscreenElement && !document.querySelector('#stage .tile')))
  await screen.click({position: {x: 8, y: 30}})
  await until('a click on it is enough to watch again', () => page.evaluate(() => Boolean(document.querySelector('#stage .screen video:not([hidden])'))))
  await bo.page.click('#toggle-screen')
  await until('it goes away when Bo stops', async () => (await screen.count()) === 0)
})
