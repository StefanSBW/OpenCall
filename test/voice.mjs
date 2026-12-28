// Checks the sound: noise removal, the gate, push-to-talk and the shortcuts, in a real call and by measuring.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {pause, shot, speech, until, withApps, writeSound} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

const hiss = () => (Math.random() - 0.5) * 0.17 // about -26 dB, like a loud fan
const [fan, talking] = await Promise.all([writeSound(6, hiss), writeSound(6, speech)])

await withApps(async ({launch}) => {
  // Anna only has a noisy room, and Bo talks all the time.
  const [anna, bo] = await Promise.all([launch('Anna', {sound: fan}), launch('Bo', {sound: talking})])
  await addEachOther(anna, bo)

  const measured = await anna.page.evaluate(async () => {
    const rate = 48000
    const module = await WebAssembly.compile(await (await fetch('/rnnoise.wasm')).arrayBuffer())
    /** Runs a sound through our own microphone chain, faster than it would play. */
    const through = async (samples, options) => {
      const context = new OfflineAudioContext(1, samples.length, rate)
      await context.audioWorklet.addModule('/voice-worklet.js')
      const node = new AudioWorkletNode(context, 'voice', {channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: options})
      const source = new AudioBufferSourceNode(context, {buffer: new AudioBuffer({length: samples.length, sampleRate: rate})})
      source.buffer.copyToChannel(samples, 0)
      source.connect(node).connect(context.destination)
      source.start()
      return (await context.startRendering()).getChannelData(0)
    }
    const db = (samples, from, to) => {
      let sum = 0
      for (let i = from * rate; i < to * rate; i++) sum += samples[i] ** 2
      return Math.round(10 * Math.log10(sum / ((to - from) * rate) + 1e-12))
    }
    const sound = (seconds, f) => Float32Array.from({length: seconds * rate}, (_, i) => f(i / rate))
    const noise = sound(4, () => (Math.random() - 0.5) * 0.17)
    const tone = sound(2, t => 0.2 * Math.sin(2 * Math.PI * 300 * t))
    const quietThenLoud = sound(4, t => (t < 2 ? 0.003 : 0.3) * Math.sin(2 * Math.PI * 300 * t))
    const plain = {module: null, gain: 1, gate: null}
    const same = await through(tone, plain)
    const gated = await through(quietThenLoud, {...plain, gate: -40})
    // The chain works 10 ms at a time, so the sound comes out a little later. Find out how much, and compare.
    let best = {error: Infinity}
    for (let delay = 0; delay < 1500; delay++) {
      let error = 0
      for (let i = rate; i < rate + 400; i++) error += (same[i + delay] - tone[i]) ** 2
      if (error < best.error) best = {delay, error}
    }
    return {
      noiseBefore: db(noise, 2, 4), noiseAfter: db(await through(noise, {...plain, module}), 2, 4),
      delayMs: best.delay / 48, error: best.error,
      louder: db(await through(tone, {...plain, gain: 2}), 1, 2) - db(tone, 1, 2),
      closed: db(gated, 1, 2), open: db(gated, 3, 4) - db(quietThenLoud, 3, 4)
    }
  })
  console.log('     measured:', JSON.stringify(measured))
  assert.ok(measured.noiseBefore - measured.noiseAfter > 25, 'the noise should be gone')
  assert.ok(measured.error < 1e-6 && measured.delayMs < 15, 'without noise removal, nothing is changed')
  assert.equal(measured.louder, 6)
  assert.ok(measured.closed < -100 && measured.open === 0, 'the gate should only stop what is quiet')

  // ---------- In a call ----------
  await anna.page.locator('#contacts button.contact').click()
  const settings = async (p, tab) => {
    if (!(await p.page.isVisible('#settings'))) await p.page.click((await p.page.isVisible('#call-settings')) ? '#call-settings' : '#open-settings')
    await p.page.click(`#tab-${tab}`)
  }
  const done = p => p.page.click('#settings [data-close]')
  const slide = (p, id, value) => p.page.$eval(id, (el, value) => {
    el.value = value
    el.dispatchEvent(new Event('input'))
    el.dispatchEvent(new Event('change'))
  }, String(value))
  await settings(anna, 'media')
  await anna.page.selectOption('#set-noise', 'off')
  await done(anna)
  await anna.page.click('#ring')
  await bo.page.click('#answer')
  const speaking = (p, name) => p.page.evaluate(async name => {
    const tile = [...document.querySelectorAll('.tile.person')].find(t => t.querySelector('.label').textContent.includes(name))
    let on = 0
    for (let i = 0; i < 12; i++) {
      on += tile.classList.contains('speaking')
      await new Promise(r => setTimeout(r, 100))
    }
    return on / 12
  }, name)
  const heard = (p, name) => async () => (await speaking(p, name).then(part => part > 0.7 || part))
  const silent = (p, name) => async () => (await speaking(p, name).then(part => part === 0 || part))

  await until('Bo hears the noise in Anna’s room', heard(bo, 'Anna'))
  await settings(anna, 'media')
  await anna.page.selectOption('#set-noise', 'strong')
  await until('it is gone with strong noise removal', silent(bo, 'Anna'))
  await until('and Anna’s own ring agrees', silent(anna, 'Anna'))
  await anna.page.selectOption('#set-noise', 'off')
  await until('it comes back without', heard(bo, 'Anna'))
  await anna.page.click('#test-mic')
  await anna.page.waitForSelector('#mic-level', {state: 'visible'})
  await slide(anna, '#set-gate', 60)
  assert.equal(await anna.page.textContent('#gate-value'), '-20 dB')
  await until('the gate stops it too', silent(bo, 'Anna'))
  await until('and the meter shows it', () => anna.page.isVisible('#mic-level.shut'))
  await shot(anna, 'v1-sound')
  await slide(anna, '#set-gain', 200)
  await until('a louder microphone does not open the gate', silent(bo, 'Anna'))
  await slide(anna, '#set-gate', 0)
  await slide(anna, '#set-gain', 100)
  await until('back to normal', heard(bo, 'Anna'))
  await done(anna)

  await settings(bo, 'media')
  await bo.page.selectOption('#set-noise', 'strong')
  await until('a voice still gets through', heard(anna, 'Bo'))
  // It isn't a real voice, so in the long run it is taken for a machine.
  await bo.page.selectOption('#set-noise', 'standard')

  // ---------- Not hearing ----------
  await done(bo)
  await bo.page.click('#toggle-deaf')
  await until('Anna sees that Bo hears nothing', () => anna.page.locator('.peer .mic-off[data-icon="headphonesOff"]').isVisible())
  await until('and Bo is silent too', silent(anna, 'Bo'))
  await bo.page.click('#toggle-deaf')
  await until('both are back', heard(anna, 'Bo'))
  await anna.page.locator('.peer.person').hover()
  await anna.page.$eval('.peer input[type=range]', el => {
    el.value = '180'
    el.dispatchEvent(new Event('input'))
  })
  await shot(anna, 'v2-louder')

  // ---------- Shortcuts ----------
  /** Presses a real key on the computer, as another program would see it. */
  const key = (name, how) => {
    // The library can press keys itself on Windows only.
    if (process.platform !== 'win32') return execFileSync('xdotool', [`key${how}`, name])
    return bo.app.evaluate((_electron, [name, how]) => {
      const {uIOhook, UiohookKey} = process.getBuiltinModule('node:module').createRequire(`${process.cwd()}/`)('uiohook-napi')
      uIOhook.keyToggle(UiohookKey[name], how)
    }, [name, how])
  }
  await settings(bo, 'keys')
  const choose = async (what, name) => {
    await bo.page.click(`[data-shortcut="${what}"]`)
    await pause(300)
    await key(name, 'down')
    await key(name, 'up')
  }
  const label = what => bo.page.textContent(`[data-shortcut="${what}"]`)
  await choose('talk', 'F9')
  await until('a shortcut can be chosen', async () => (await label('talk')) === 'F9' || label('talk'))
  await choose('mute', 'F10')
  await until('and another', async () => (await label('mute')) === 'F10')
  await bo.page.click('[data-shortcut="talk"]')
  await bo.page.click('[data-shortcut="talk"]')
  await until('calling it off keeps the old one', async () => (await label('talk')) === 'F9')
  await bo.page.selectOption('#set-talk', 'push')
  await shot(bo, 'v3-keys')
  await done(bo)
  await until('with push-to-talk Bo is silent', silent(anna, 'Bo'))
  await key('F9', 'down')
  await until('until the key is held down', heard(anna, 'Bo'))
  await key('F9', 'up')
  await until('and silent again after', silent(anna, 'Bo'))
  await key('F10', 'down')
  await key('F10', 'up')
  await until('the other shortcut turns the microphone off', () => anna.page.locator('.peer .mic-off[data-icon="micOff"]').isVisible())
  await bo.page.click('#leave')
})
