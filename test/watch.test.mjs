import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {matchSite, SITES, youtubeId} from '../src/renderer/sites.js'
import {cleanItem, Watch} from '../src/renderer/watch.js'

const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'))

test('the extension runs on exactly the services OpenCall knows', () => {
  const [page, player] = manifest.content_scripts
  const hosts = player.matches.map(m => new URL(m.replace('*', '')).hostname)
  assert.deepEqual(hosts.toSorted(), SITES.flatMap(s => s.hosts).toSorted())
  assert.deepEqual(page.matches, ['https://www.netflix.com/*', 'https://www.disneyplus.com/*'])
})

test('addresses are recognised, and nothing personal in them is passed on', () => {
  const key = address => matchSite(address)?.key
  assert.equal(key('https://www.netflix.com/watch/81234567?trackId=155573560&tctx=secret'), 'netflix/81234567')
  assert.equal(key('https://www.netflix.com/dk/watch/81234567'), 'netflix/81234567')
  assert.equal(matchSite('https://www.netflix.com/watch/81234567?trackId=1#x').url, 'https://www.netflix.com/watch/81234567')
  assert.equal(key('https://www.disneyplus.com/da-dk/play/7df81cf5-6be5-4e05-9ff6-da33baf0b94d'), 'disney/7df81cf5-6be5-4e05-9ff6-da33baf0b94d')
  assert.equal(key('https://play.hbomax.com/video/watch/aaaa-1/bbbb-2'), 'hbo/aaaa-1/bbbb-2')
  assert.equal(key('https://www.dr.dk/drtv/se/matador_-dagen-foer_12345'), 'dr/matador_-dagen-foer_12345')
  assert.equal(key('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RD1'), 'youtube/dQw4w9WgXcQ')
  for (const bad of ['https://www.netflix.com/browse', 'http://www.netflix.com/watch/1', 'https://evil.example/watch/1', 'https://www.netflix.com.evil.example/watch/1', 'https://a@www.netflix.com/watch/1', 'javascript:alert(1)', '', null, 7]) assert.equal(matchSite(bad), null, String(bad))
})

test('videos are found in every kind of YouTube link', () => {
  for (const link of ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://www.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ&t=42s', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', ' https://music.youtube.com/watch?v=dQw4w9WgXcQ ', 'https://youtube.com/live/dQw4w9WgXcQ']) assert.equal(youtubeId(link), 'dQw4w9WgXcQ', link)
  for (const link of ['https://youtube.com/@name', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://youtu.be/short']) assert.equal(youtubeId(link), null, link)
})

test('only known things can be put in front of others', () => {
  assert.equal(cleanItem({kind: 'site', url: 'https://evil.example/', ref: 'x'}), null)
  assert.equal(cleanItem({kind: 'youtube', ref: '"><script>'}), null)
  assert.equal(cleanItem({kind: 'file', ref: 'a', title: 'x', duration: Infinity}), null)
  // The address is always taken from the list, whatever else is claimed.
  assert.deepEqual(cleanItem({kind: 'site', url: 'https://www.netflix.com/watch/5?x=1', ref: 'else', site: 'disney', title: 'En \u202efilm'}), {kind: 'site', ref: 'netflix/5', url: 'https://www.netflix.com/watch/5', site: 'netflix', title: 'En film'})
})

// ---------- Several people watching, on a pretend clock ----------

const FILM = {kind: 'youtube', ref: 'dQw4w9WgXcQ', title: 'Film'}
/** A player that takes a while to do what it is told, as real ones do. */
class Player {
  tolerance = 1
  settle = 1500
  lead = 0.2
  seeks = 0
  #todo = []
  #at
  constructor(clock, {slow = 300, ready = 0, speed = 1} = {}) {
    Object.assign(this, {clock, slow, speed, from: clock.now + ready, pos: 0, playing: false, stalled: false})
    this.#at = clock.now
  }
  run() {
    const {now} = this.clock
    if (this.playing && !this.stalled && now >= this.from) this.pos += ((now - this.#at) / 1000) * this.speed
    this.#at = now
    while (this.#todo[0]?.at <= now) this.#todo.shift().act()
  }
  #later(act) {
    this.#todo.push({at: this.clock.now + this.slow, act})
  }
  read() {
    return this.clock.now < this.from ? null : {pos: this.pos, playing: this.playing, buffering: this.playing && this.stalled, ended: false}
  }
  play() { this.#later(() => (this.playing = true)) }
  pause() { this.#later(() => (this.playing = false)) }
  seek(pos) {
    this.seeks++
    this.#later(() => (this.pos = pos))
  }
}

const cinema = (names, delay = 60) => {
  const clock = {now: 1_000_000}
  const post = []
  const all = {}
  const join = (name, options) => {
    const others = () => Object.keys(all).filter(n => n !== name)
    const to = id => state => post.push({at: clock.now + delay, from: name, to: id, state: structuredClone(state)})
    const watch = new Watch({me: name, send: state => others().forEach(id => to(id)(state)), delayTo: () => delay, now: () => clock.now})
    watch.addEventListener('change', ({detail: {was, state}}) => {
      if (state.item && state.item.ref !== was.item?.ref) watch.attach((all[name].player = new Player(clock, options)))
    })
    all[name] = {watch, player: null}
    for (const id of others()) all[id].watch.greet(to(name))
    return all[name]
  }
  const run = seconds => {
    for (let ms = 0; ms < seconds * 1000; ms += 10) {
      clock.now += 10
      for (const m of post.filter(m => m.at <= clock.now)) {
        post.splice(post.indexOf(m), 1)
        all[m.to]?.watch.receive(m.from, m.state)
      }
      for (const {watch, player} of Object.values(all)) {
        player?.run()
        if (clock.now % 250 === 0) watch.tick()
      }
    }
  }
  const spread = () => {
    const places = Object.values(all).map(p => p.player.pos)
    return Math.max(...places) - Math.min(...places)
  }
  for (const name of names) join(name)
  return {all, run, spread, join, clock, post}
}

test('everyone starts, pauses and jumps together', () => {
  const {all: {a, b, c}, run, spread} = cinema(['a', 'b', 'c'])
  a.watch.start(FILM)
  run(10)
  assert.ok(a.player.playing && b.player.playing && c.player.playing)
  assert.ok(a.player.pos > 7 && spread() < 1, `${spread()}`)
  b.player.playing = false // Bo presses pause in the player itself
  run(3)
  assert.ok(!a.player.playing && !c.player.playing)
  assert.ok(spread() < 0.6, `${spread()}`)
  c.watch.setPlaying(true)
  run(3)
  assert.ok(a.player.playing && b.player.playing)
  c.player.pos = 600 // and Carl drags the line to another place
  run(5)
  assert.ok(a.player.pos > 600 && b.player.pos > 600 && spread() < 1, `${spread()}`)
  a.watch.stop()
  run(1)
  assert.ok(!b.watch.item && !c.watch.item)
})

test('a jump counts even if the player first has to load the new place', () => {
  const {all: {a, b}, run, spread} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(10)
  for (const [pos, playing] of [[300, true], [20, false]]) {
    a.watch.setPlaying(playing)
    run(3)
    const read = b.player.read
    b.player.pos = pos
    b.player.read = function () { return {...read.call(this), buffering: true} }
    run(0.8)
    b.player.read = read
    run(5)
    assert.ok(Math.abs(a.player.pos - pos) < 8 && spread() < 1, `${a.player.pos} ${b.player.pos}`)
  }
})

test('a service that begins where this person last stopped does not take the others along', () => {
  const {all: {a}, run, spread, join} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(30)
  const late = join('c', {ready: 2000})
  run(2.6)
  late.player.pos = 1800
  run(6)
  assert.ok(a.player.pos < 45 && spread() < 1, `${a.player.pos} ${late.player.pos}`)
  a.player.pos = 500 // but a jump of their own right after is still theirs
  run(4)
  assert.ok(late.player.pos > 500 && spread() < 1)
})

test('an advert or a slow start for one person does not disturb the others', () => {
  const {all: {a, b}, run, spread, join} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(60)
  const late = join('c', {ready: 20_000})
  run(15)
  assert.ok(a.player.playing && a.player.pos > 70 && a.player.seeks <= 1)
  assert.equal(b.player.seeks <= 1, true)
  run(12)
  assert.ok(late.player.playing && spread() < 1, `${spread()}`)
})

test('everyone waits a little for a connection that stops, but not forever', () => {
  const {all: {a, b}, run, spread} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(20)
  b.player.stalled = true
  run(4)
  assert.equal(a.watch.holding, 'b')
  assert.ok(!a.player.playing)
  b.player.stalled = false
  run(4)
  assert.ok(a.watch.holding === '' && a.player.playing && b.player.playing && spread() < 1.5, `${spread()}`)
  run(25)
  b.player.stalled = true
  run(20)
  assert.ok(a.player.playing, 'they go on without')
  b.player.stalled = false
  run(8)
  assert.ok(b.player.playing && spread() < 1, `${spread()}`)
})

test('nobody waits for someone who has left', () => {
  const {all, run} = cinema(['a', 'b', 'c'])
  all.a.watch.start(FILM)
  run(10)
  all.b.player.stalled = true
  run(3)
  assert.equal(all.a.watch.holding, 'b')
  delete all.b
  for (const id of ['a', 'c']) all[id].watch.present(['a', 'c'].filter(k => k !== id))
  run(4)
  assert.ok(all.a.player.playing && all.c.player.playing)
})

test('playing a little too fast or slow is corrected without jumping all the time', () => {
  const {all: {a, b}, run, spread} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(5)
  b.player.speed = 0.99
  run(600)
  assert.ok(spread() < 1.3, `${spread()}`)
  assert.ok(b.player.seeks < 12, `${b.player.seeks}`)
})

test('two who press at the same moment end the same way', () => {
  const {all: {a, b}, run, spread} = cinema(['a', 'b'], 200)
  a.watch.start(FILM)
  run(10)
  a.watch.jump(100)
  b.watch.jump(500)
  run(6)
  assert.ok(spread() < 1, `${spread()}`)
  a.watch.setPlaying(false)
  b.watch.jump(50)
  run(6)
  assert.equal(a.player.playing, b.player.playing)
  assert.ok(spread() < 1, `${spread()}`)
})

test('the player asks for a click instead of stopping everyone when the browser refuses to play', () => {
  const {all: {a, b}, run} = cinema(['a', 'b'])
  a.watch.start(FILM)
  run(0.2)
  b.player.play = () => {}
  run(10)
  assert.ok(a.player.playing)
  assert.equal(b.watch.status, 'stuck')
  b.player.playing = true // the user clicks
  run(4)
  assert.equal(b.watch.status, '')
})
