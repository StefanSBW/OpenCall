// Plays a real YouTube video inside OpenCall. It needs the internet, and YouTube may refuse computers in a data centre.
import {shot, until, withApps} from './apps.mjs'

await withApps(async ({launch}) => {
  const anna = await launch('Anna')
  await anna.page.click('#open-room')
  await anna.page.click('#new-code')
  await anna.page.click('#join')
  await anna.page.click('#toggle-watch')
  await anna.page.fill('#watch-address', 'https://www.youtube.com/watch?v=aqz-KE-bpKQ') // Big Buck Bunny, free to show anywhere
  await anna.page.press('#watch-address', 'Enter')
  try {
    await until('YouTube plays inside OpenCall', async () => {
      const text = await anna.page.textContent('#watch-status')
      return /^Spiller · 0:(0[5-9]|[1-5]\d)/.test(text) || `${await anna.page.textContent('#watch-title')}: ${text}`
    }, 40_000)
  } catch (err) {
    // What YouTube itself says is hidden inside its player.
    for (const frame of anna.page.frames().slice(1)) console.log(frame.url(), await frame.evaluate(() => document.body.innerText).catch(e => e.message))
    throw err
  } finally {
    await shot(anna, 'y1-youtube')
  }
})
