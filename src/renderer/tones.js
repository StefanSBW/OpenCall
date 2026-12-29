/**
 * Every sound that can be chosen for a call or a message. They are made here from oscillators and noise, so there are no
 * recordings to own. The melodies are either our own or so old that nobody owns them.
 */

// ---------- Instruments ----------

/**
 * parts: [times the pitch, loudness, share of the length]. attack: seconds until full loudness. hold: stays loud instead
 * of fading like something that was struck. ring: seconds a note at least sounds. waver: [times a second, share of the pitch].
 * noise: a filter for noise around the pitch, instead of a tone.
 */
const INSTRUMENTS = {
  soft: {type: 'triangle', attack: 0.02},
  sine: {attack: 0.01},
  bell: {parts: [[0.5, 0.25, 1], [1, 1, 0.9], [2, 0.5, 0.6], [2.76, 0.3, 0.4], [5.4, 0.12, 0.2]], ring: 1.6},
  box: {parts: [[1, 1, 1], [2, 0.18, 0.5], [6.27, 0.12, 0.12]], ring: 0.9},
  glass: {parts: [[1, 1, 1], [2.32, 0.35, 0.6], [4.25, 0.15, 0.3]], ring: 0.7},
  marimba: {parts: [[1, 1, 1], [3.93, 0.3, 0.25], [9.2, 0.08, 0.1]], ring: 0.45},
  wood: {parts: [[1, 1, 1], [2.57, 0.6, 0.5], [4.6, 0.25, 0.3]], ring: 0.12},
  harp: {parts: [[1, 1, 1], [2, 0.45, 0.6], [3, 0.25, 0.4], [4, 0.14, 0.3], [5, 0.08, 0.2]], ring: 1.1},
  piano: {parts: [[1, 1, 1], [2, 0.4, 0.7], [3, 0.2, 0.5], [4, 0.12, 0.35], [6, 0.05, 0.2]], attack: 0.006, ring: 0.8},
  strings: {parts: [[1, 1, 1], [2, 0.5, 1], [3, 0.3, 1], [4, 0.18, 1], [5, 0.1, 1]], attack: 0.05, hold: true, waver: [5.5, 0.004]},
  organ: {parts: [[0.5, 0.6, 1], [1, 1, 1], [2, 0.7, 1], [3, 0.35, 1], [4, 0.35, 1], [8, 0.12, 1]], attack: 0.015, hold: true},
  pad: {parts: [[1, 1, 1], [1.004, 0.8, 1], [2, 0.25, 1]], attack: 0.25, hold: true},
  synth: {parts: [[1, 0.6, 1], [1.007, 0.6, 1], [0.5, 0.4, 1]], type: 'sawtooth', attack: 0.01, dull: 5},
  chip: {type: 'square', attack: 0.003, hold: true},
  ghost: {parts: [[1, 1, 1], [2, 0.12, 1]], attack: 0.15, hold: true, waver: [5, 0.018]},
  line: {attack: 0.02, hold: true},
  drum: {attack: 0.002},
  hiss: {noise: 'highpass', attack: 0.004},
  puff: {noise: 'bandpass', attack: 0.004},
  thud: {noise: 'lowpass', attack: 0.004}
}

// ---------- Notes ----------

const STEPS = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11}
/** 'A4' is 440. Numbers are left as they are. */
export const hertz = pitch => {
  if (typeof pitch === 'number') return pitch
  const [, letter, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(pitch) ?? []
  if (!letter) throw new Error(`Not a note: ${pitch}`)
  return 440 * 2 ** ((STEPS[letter] + (sign === '#' ? 1 : sign === 'b' ? -1 : 0) + (octave - 4) * 12 - 9) / 12)
}

/** One note: when in seconds, on what, which pitch, for how long, how loud, and a pitch to slide to. */
const note = (at, on, pitch, length, volume = 1, to = null) => ({at, on, pitch: hertz(pitch), length: Math.max(length, INSTRUMENTS[on].ring ?? 0), volume, to: to && hertz(to)})

/** A melody such as 'E5 E5 E5:2 - C4+E4:3': pitches with the number of beats, '-' for a pause and '+' between notes together. */
const tune = (on, tempo, text, {at = 0, volume = 1} = {}) => {
  const notes = []
  for (const word of text.trim().split(/\s+/)) {
    const [pitches, beats = '1'] = word.split(':')
    const length = (Number(beats) * 60) / tempo
    if (pitches !== '-') for (const pitch of pitches.split('+')) notes.push(note(at, on, pitch, length * 0.96, volume))
    at += length
  }
  return notes
}
/** The same again at other times. */
const again = (times, notes) => times.flatMap(by => notes.map(n => ({...n, at: n.at + by})))
const range = (count, make) => Array.from({length: count}, (_, i) => make(i)).flat()

// Things that are heard in more than one sound.
const sleigh = (at, volume = 1) => [note(at, 'hiss', 7000, 0.16, volume), note(at, 'glass', 4186, 0.1, volume * 0.12), note(at + 0.012, 'glass', 5274, 0.1, volume * 0.1)]
const heartbeat = at => [note(at, 'drum', 130, 0.2, 1, 55), note(at, 'thud', 420, 0.07, 0.5), note(at + 0.24, 'drum', 110, 0.26, 0.8, 48), note(at + 0.24, 'thud', 360, 0.07, 0.35)]
const cheep = (at, volume = 1) => [note(at, 'sine', 2700, 0.09, volume, 3700), note(at + 0.1, 'sine', 3500, 0.08, volume * 0.8, 2600)]
const trill = (at, pitch, count, volume = 1) => range(count, i => [note(at + i * 0.075, 'sine', pitch * (i % 2 ? 1.18 : 1), 0.075, volume, pitch * (i % 2 ? 1 : 1.25))])
const bubble = (at, pitch, volume = 1) => [note(at, 'sine', pitch, 0.11, volume, pitch * 2.1)]
const rocket = (at, volume = 1) => [
  note(at, 'sine', 700, 0.55, volume * 0.25, 2600), note(at, 'hiss', 3000, 0.5, volume * 0.1),
  note(at + 0.6, 'thud', 900, 0.6, volume * 1.4, 120), note(at + 0.6, 'drum', 120, 0.35, volume * 0.8, 40),
  ...range(14, i => [note(at + 0.72 + i * 0.05 + (i % 3) * 0.017, 'hiss', 4500 + (i % 4) * 900, 0.04, volume * (0.6 - i * 0.035))])
]
const crackle = (from, to, volume = 1) => range(Math.floor((to - from) * 13), i => {
  const at = from + i / 13 + ((i * 37) % 11) / 160
  return [note(at, 'puff', 1300 + ((i * 53) % 9) * 330, 0.03, volume * (0.35 + ((i * 29) % 7) / 9))]
})
const knock = (at, volume = 1) => [note(at, 'wood', 210, 0.16, volume), note(at, 'thud', 700, 0.09, volume * 0.8)]
const owl = (at, volume = 1) => [note(at, 'ghost', 370, 0.2, volume, 395), note(at + 0.34, 'ghost', 385, 0.55, volume, 330)]
const phoneBell = at => range(20, i => [note(at + i * 0.045, 'glass', i % 2 ? 1480 : 1245, 0.12, 0.9)])

// ---------- Sounds ----------

export const HOLIDAYS = ['Jul', 'Nytår', 'Fastelavn', 'Valentinsdag', 'Påske', 'Sankt Hans', 'Halloween']

/** `length` is in seconds. A sound for a call starts over after it. `room` is how much of a room is heard around it. */
const sound = (id, name, length, notes, {holiday = null, room = 0.12} = {}) => ({id, name, length, notes, holiday, room})

const classic = [[0, 659, 0.32], [0.18, 784, 0.32], [0.36, 988, 0.5], [0.9, 659, 0.32], [1.08, 784, 0.32], [1.26, 988, 0.6]]

const incoming = [
  sound('classic', 'Klassisk', 3, classic.map(([at, pitch, length]) => note(at, 'soft', pitch, length)), {room: 0}),
  sound('marimba', 'Marimba', 4, [
    ...tune('marimba', 280, 'C5 E5 G5 E5 A5 G5 E5:2 C5 E5 G5 E5 D5:2 C5:2'),
    ...tune('marimba', 280, 'C4:4 A3:4 F3:4 G3:2 C4:2', {volume: 0.6})
  ]),
  sound('harp', 'Harpe', 4.5, tune('harp', 420, 'C4 E4 G4 B4 C5 E5 G5 B5 C6:4 - - A3 C4 E4 G4 A4 C5 E5 G5 A5:4'), {room: 0.3}),
  sound('music-box', 'Spilledåse', 5, [
    ...tune('box', 170, 'G5 E5 C6 G5 A5 F5:1.5 E5:0.5 D5 G5 E5 C5:3'),
    ...tune('box', 170, 'C4:3 F4:3 G4:3 C4:3', {volume: 0.45})
  ], {room: 0.25}),
  sound('chimes', 'Klokkespil', 6, tune('bell', 110, 'E5 C5 D5 G4:2 G4 D5 E5 C5:2'), {room: 0.35}),
  sound('phone', 'Gammel telefon', 4, [...phoneBell(0), ...phoneBell(1.25)], {room: 0.1}),
  sound('digital', 'Digital', 3, again([0, 0.62], tune('chip', 720, 'B5 E6 B5 E6 B5 E6', {volume: 0.6})), {room: 0}),
  sound('arcade', 'Spillehal', 3.8, [
    ...tune('chip', 480, 'C5 E5 G5 C6 G5 C6 E6:2 D5 F5 A5 D6 A5 D6 F6:2 G6:2 E6:2 C6:3'),
    ...tune('soft', 480, 'C3:4 C3:4 D3:4 D3:4 G3:2 G3:2 C3:3', {volume: 1.4})
  ], {room: 0.05}),
  sound('synth', 'Synthwave', 4.2, [
    ...tune('synth', 440, 'A3 A4 E4 A4 C5 A4 E4 A4 F3 A4 C4 A4 C5 A4 F4 A4 G3 B4 D4 B4 D5 B4 G4 B4'),
    ...tune('pad', 440, 'A3+C4+E4:8 F3+A3+C4:8 G3+B3+D4:8', {volume: 0.35})
  ], {room: 0.25}),
  sound('calm', 'Rolig', 6, [
    ...tune('pad', 60, 'F3+A3+C4+E4:2.4 C3+G3+B3+E4:2.6', {volume: 0.5}),
    ...tune('harp', 150, '- C5 E5 G5:2 - - B4 E5 G5:3', {volume: 0.8})
  ], {room: 0.4}),
  sound('lounge', 'Lounge', 5, [
    ...tune('piano', 260, 'D4+F4+A4+C5:1.5 D4+F4+A4+C5:2.5 G3+F4+B4+E5:1.5 G3+F4+B4+E5:2.5 C4+E4+G4+B4:1.5 C4+E4+G4+B4:4', {volume: 0.6}),
    ...tune('sine', 260, 'D3:3 A3 G3:3 D3 C3:3 G3 C3:2'),
    ...range(8, i => [note(i * 0.4615, 'hiss', 8000, 0.05, i % 2 ? 0.35 : 0.15)])
  ], {room: 0.2}),
  sound('elise', 'Für Elise (Beethoven)', 5.2, [
    ...tune('piano', 400, 'E5 D#5 E5 D#5 E5 B4 D5 C5 A4:3 C4 E4 A4 B4:3 E4 G#4 B4 C5:3'),
    ...tune('piano', 400, '-:8 A2 E3 A3 -:3 E2 E3 G#3 -:3 A2 E3 A3', {volume: 0.6})
  ], {room: 0.25}),
  sound('ode', 'Ode til glæden (Beethoven)', 5.6, [
    ...tune('strings', 200, 'E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4:1.5 D4:0.5 D4:2'),
    ...tune('strings', 200, 'C3+G3:4 G3+B3:4 C3+G3:4 G3+C4:2 G3+B3:2', {volume: 0.4})
  ], {room: 0.35}),

  sound('jingle-bells', 'Jingle Bells', 5.4, [
    ...tune('box', 210, 'E5 E5 E5:2 E5 E5 E5:2 E5 G5 C5:1.5 D5:0.5 E5:4'),
    ...tune('harp', 210, 'C4:4 C4:4 C4:4 C4+G4:4', {volume: 0.4}),
    ...range(16, i => sleigh((i * 60) / 210, i % 2 ? 0.16 : 0.3))
  ], {holiday: 'Jul', room: 0.25}),
  sound('silent-night', 'Glade jul', 7.6, [
    ...tune('box', 116, 'G4:1.5 A4:0.5 G4 E4:3 G4:1.5 A4:0.5 G4 E4:3'),
    ...tune('pad', 116, 'C4+G3:6 C4+G3:6', {volume: 0.25})
  ], {holiday: 'Jul', room: 0.4}),
  sound('deck-the-halls', 'Deck the Halls', 5.7, [
    ...tune('bell', 210, 'G5:1.5 F5:0.5 E5 D5 C5 D5 E5 C5 D5:0.5 E5:0.5 F5:0.5 D5:0.5 E5:1.5 D5:0.5 C5 B4 C5:2'),
    ...tune('harp', 210, 'C4:2 G3:2 C4:2 C4:2 G3:2 C4:2 G3:2 C4:2', {volume: 0.6})
  ], {holiday: 'Jul', room: 0.25}),
  sound('merry-christmas', 'We Wish You a Merry Christmas', 6.4, [
    ...tune('glass', 210, 'D5 G5 G5:0.5 A5:0.5 G5:0.5 F#5:0.5 E5 E5 E5 A5 A5:0.5 B5:0.5 A5:0.5 G5:0.5 F#5 D5 D5 B5 B5:0.5 C6:0.5 B5:0.5 A5:0.5 G5 E5'),
    ...tune('harp', 210, '- G3:3 C4:3 A3:3 D4:3 B3:3 E4:2', {volume: 0.6}),
    ...range(6, i => sleigh(((1 + i * 3) * 60) / 210, 0.22))
  ], {holiday: 'Jul', room: 0.25}),
  sound('auld-lang-syne', 'Auld Lang Syne', 7.4, [
    ...tune('strings', 150, 'C4 F4:1.5 F4:0.5 F4 A4 G4:1.5 F4:0.5 G4 A4 F4:1.5 F4:0.5 A4 C5 D5:3'),
    ...tune('strings', 150, '- F3+C4:4 C3+E4:4 F3+C4:4 Bb3+F4:3', {volume: 0.35})
  ], {holiday: 'Nytår', room: 0.35}),
  sound('fireworks', 'Fyrværkeri', 5.4, [...rocket(0), ...rocket(1.3, 0.8), ...rocket(1.9), ...tune('glass', 300, 'C6 E6 G6 C7:3', {at: 3.3, volume: 0.4})], {holiday: 'Nytår', room: 0.35}),
  sound('barrel', 'Slå katten af tønden', 4, [
    ...again([0, 1.5], [...knock(0), ...knock(0.375), ...knock(0.75), ...knock(0.94, 0.7), ...knock(1.125)]),
    ...tune('marimba', 320, 'C5 E5 G5 E5 F5 D5 B4 G4 C5 E5 G5 E5 D5 B4 C5:2', {volume: 0.7})
  ], {holiday: 'Fastelavn', room: 0.15}),
  sound('heart', 'Hjertebanken', 5, [
    ...again([0, 1.1, 2.2, 3.3], heartbeat(0)),
    ...tune('harp', 109, 'E5 G5:0.5 C6:1.5 B5 G5:0.5 A5:1.5', {at: 0.5, volume: 0.4}),
    ...tune('pad', 109, 'C4+E4+G4:4 F3+A3+C4:3.5', {volume: 0.25})
  ], {holiday: 'Valentinsdag', room: 0.3}),
  sound('spring', 'Foråret (Vivaldi)', 5.6, [
    ...tune('strings', 105, 'E5:0.5 G#5:0.5 G#5:0.5 G#5:0.5 F#5:0.25 E5:0.25 B5:1.5 B5:0.25 A5:0.25 G#5:0.5 G#5:0.5 G#5:0.5 F#5:0.25 E5:0.25 B5:1.5'),
    ...tune('strings', 105, '-:0.5 E4+G#4:4 E4+B4:3.5', {volume: 0.3})
  ], {holiday: 'Påske', room: 0.3}),
  sound('birds', 'Fuglekvidder', 4.6, [
    ...trill(0, 2600, 7), ...cheep(0.8), ...cheep(1.05), note(1.6, 'sine', 3400, 0.3, 0.8, 2300), ...trill(2.1, 3000, 9, 0.8), ...cheep(3),
    ...tune('harp', 200, 'G4 C5 E5 G5:2 - F4 A4 C5 F5:2', {volume: 0.5})
  ], {holiday: 'Påske', room: 0.3}),
  sound('midsummer', 'Bål i sommernatten', 6, [
    ...crackle(0, 5.4, 0.7),
    ...tune('harp', 150, 'D4 F#4 A4 D5:2 B4 A4:2 G3 B3 D4 G4 F#4:2')
  ], {holiday: 'Sankt Hans', room: 0.25}),
  sound('toccata', 'Toccata (Bach)', 6, [
    ...tune('organ', 60, 'A5:0.09 G5:0.09 A5:1.1 -:0.35 G5:0.13 F5:0.13 E5:0.13 D5:0.13 C#5:0.45 D5:1'),
    ...tune('organ', 60, 'A4:0.09 G4:0.09 A4:1.1 -:0.35 G4:0.13 F4:0.13 E4:0.13 D4:0.13 C#4:0.45 D4:1', {volume: 0.6}),
    note(3.9, 'organ', 'D3', 1.3, 0.8)
  ], {holiday: 'Halloween', room: 0.5}),
  sound('mountain-king', 'I Dovregubbens hal (Grieg)', 6, [
    ...tune('marimba', 340, 'B3 C#4 D4 E4 F#4 D4 F#4:2 F4 C#4 F4:2 E4 C4 E4:2 B3 C#4 D4 E4 F#4 D4 F#4 B4 A4 F#4 D4 F#4 A4:3'),
    ...tune('piano', 340, 'B2:2 F#3:2 B2:2 F#3:2 B2:2 F3:2 B2:2 E3:2 B2:2 F#3:2 B2:2 F#3:2 D3:2 A3:2 D3:3', {volume: 0.5})
  ], {holiday: 'Halloween', room: 0.2}),
  sound('ghost', 'Spøgelse', 5.6, [
    note(0, 'ghost', 'A4', 1.3, 1, 'E5'), note(1.3, 'ghost', 'E5', 1.5, 1, 'D#4'), note(3, 'ghost', 'D5', 1.8, 0.8, 'G#4'),
    ...tune('pad', 60, 'A3+C4+D#4:2.6 G#3+B3+D4:2.4', {volume: 0.35})
  ], {holiday: 'Halloween', room: 0.55})
]

const outgoing = [
  sound('classic', 'Klassisk', 4, [note(0, 'soft', 440, 0.9)], {room: 0}),
  sound('telephone', 'Telefon', 5, [note(0, 'line', 425, 1)], {room: 0}),
  sound('pulse', 'Blød puls', 3.6, [note(0, 'pad', 'A4', 0.9), note(0.45, 'pad', 'E5', 1.1, 0.6)], {room: 0.35}),
  sound('marimba', 'Marimba', 3.6, tune('marimba', 260, 'G4 C5 E5:3'), {room: 0.2}),
  sound('harp', 'Harpe', 4.4, tune('harp', 260, 'F4 A4 C5 E5 G5:4'), {room: 0.35}),
  sound('sonar', 'Sonar', 4, [note(0, 'sine', 880, 1.6), note(0.55, 'sine', 880, 1.2, 0.25)], {room: 0.5}),
  sound('clouds', 'Skyer', 6, tune('pad', 60, 'F3+A3+E4:2.7 G3+B3+D4:2.7'), {room: 0.45}),
  sound('canon', 'Ventemusik (Pachelbel)', 9.6, [
    ...tune('harp', 110, 'F#5:2 E5:2 D5:2 C#5:2 B4:2 A4:2 B4:2 C#5:2', {volume: 0.8}),
    ...tune('harp', 110, 'D4 A4 A3 E4 B3 F#4 F#3 C#4 G3 D4 D3 A3 G3 D4 A3 E4', {volume: 0.5})
  ], {room: 0.35}),

  sound('sleigh-bells', 'Kanebjælder', 3.6, range(6, i => sleigh(i * 0.3, i % 2 ? 0.55 : 1)), {holiday: 'Jul', room: 0.2}),
  sound('snow', 'Klokker i sneen', 5, tune('box', 130, 'E5 G5 C6:2 B5 G5:2'), {holiday: 'Jul', room: 0.5}),
  sound('countdown', 'Nedtælling', 5, [...range(6, i => [note(i * 0.5, 'wood', i % 2 ? 900 : 1200, 0.06)]), note(3, 'bell', 'C5', 0.9, 0.7)], {holiday: 'Nytår', room: 0.2}),
  sound('parade', 'Fastelavnsoptog', 4, [
    ...tune('marimba', 300, 'C5 C5 E5 G5:2 E5 C5:2'),
    ...range(4, i => [note(i * 0.4, 'thud', 320, 0.12, 0.9), note(i * 0.4 + 0.2, 'hiss', 5000, 0.06, 0.3)])
  ], {holiday: 'Fastelavn'}),
  sound('heart', 'Hjerteslag', 2.4, again([0, 1.1], heartbeat(0)), {holiday: 'Valentinsdag', room: 0.1}),
  sound('chicks', 'Påskekyllinger', 4, [...cheep(0), ...cheep(0.3), ...cheep(0.95, 0.7), ...cheep(1.5), ...cheep(1.75, 0.8)], {holiday: 'Påske', room: 0.1}),
  sound('bonfire', 'Knitrende bål', 4, crackle(0, 3.8), {holiday: 'Sankt Hans', room: 0.1}),
  sound('cauldron', 'Heksegryde', 4, range(12, i => bubble(i * 0.21 + ((i * 7) % 5) * 0.03, 190 + ((i * 5) % 7) * 45, 0.6 + (i % 3) * 0.2)), {holiday: 'Halloween', room: 0.3}),
  sound('midnight', 'Midnat', 5, [note(0, 'bell', 'E4', 3), note(1.6, 'bell', 'Bb3', 3, 0.9), note(3, 'ghost', 'E5', 1.2, 0.2, 'D5')], {holiday: 'Halloween', room: 0.5})
]

const message = [
  sound('bubble', 'Boble', 0.6, [...bubble(0, 420), ...bubble(0.1, 620, 0.8)], {room: 0.1}),
  sound('drop', 'Dråbe', 0.7, [note(0, 'sine', 1500, 0.05, 0.6, 700), note(0.05, 'sine', 700, 0.16, 1, 1500)], {room: 0.35}),
  sound('ping', 'Pling', 1, [note(0, 'glass', 'E6', 0.8)], {room: 0.2}),
  sound('two', 'To toner', 0.9, [note(0, 'soft', 'G5', 0.2), note(0.12, 'soft', 'C6', 0.45)], {room: 0.1}),
  sound('bell', 'Klokke', 1.7, [note(0, 'bell', 'A5', 1.3)], {room: 0.25}),
  sound('marimba', 'Marimba', 0.9, tune('marimba', 520, 'E5 A5:2'), {room: 0.15}),
  sound('harp', 'Harpe', 1.4, tune('harp', 720, 'C5 E5 G5 C6'), {room: 0.3}),
  sound('knock', 'Bank på', 0.6, [...knock(0), ...knock(0.15, 0.85)], {room: 0.15}),
  sound('coin', 'Mønt', 0.8, [note(0, 'chip', 'B5', 0.08), note(0.08, 'soft', 'E6', 0.5), note(0.08, 'chip', 'E6', 0.12, 0.5)], {room: 0.05}),
  sound('whistle', 'Fløjt', 0.8, [note(0, 'sine', 1100, 0.18, 1, 1900), note(0.24, 'sine', 1900, 0.3, 1, 1000)], {room: 0.2}),
  sound('click', 'Knips', 0.4, [note(0, 'puff', 2200, 0.05), note(0, 'wood', 1300, 0.08, 0.6)], {room: 0.3}),
  sound('soft', 'Blød', 1.3, [note(0, 'pad', 'C5', 0.7, 1), note(0.12, 'pad', 'G5', 0.9, 0.7)], {room: 0.35}),

  sound('sleigh-bells', 'Kanebjælder', 1.1, [...sleigh(0), ...sleigh(0.15, 0.6), ...sleigh(0.3, 0.9)], {holiday: 'Jul', room: 0.2}),
  sound('jingle', 'Tre små bjælder', 1.3, tune('box', 400, 'E6 E6 E6:3'), {holiday: 'Jul', room: 0.25}),
  sound('star', 'Julestjerne', 1.6, tune('glass', 800, 'C6 E6 G6 B6 C7 E7:3', {volume: 0.8}), {holiday: 'Jul', room: 0.45}),
  sound('cork', 'Champagneprop', 1.3, [note(0, 'drum', 300, 0.09, 1, 900), note(0, 'thud', 1500, 0.06, 1), ...range(9, i => [note(0.18 + i * 0.085, 'hiss', 6000, 0.12, 0.3 - i * 0.03)])], {holiday: 'Nytår', room: 0.25}),
  sound('rocket', 'Raket', 1.8, rocket(0), {holiday: 'Nytår', room: 0.3}),
  sound('barrel', 'Tøndeslag', 0.9, [...knock(0), ...knock(0.2, 0.8), ...range(5, i => [note(0.34 + i * 0.05, 'wood', 700 + i * 130, 0.06, 0.45)])], {holiday: 'Fastelavn', room: 0.15}),
  sound('heart', 'Hjerteslag', 1.5, [...heartbeat(0), note(0.24, 'harp', 'E5', 0.8, 0.4), note(0.34, 'harp', 'G5', 0.8, 0.4)], {holiday: 'Valentinsdag', room: 0.15}),
  sound('chick', 'Kylling', 0.7, [...cheep(0), ...cheep(0.24, 0.8)], {holiday: 'Påske', room: 0.1}),
  sound('spark', 'Gnist', 0.8, [...crackle(0, 0.45), note(0.1, 'glass', 'A6', 0.5, 0.25)], {holiday: 'Sankt Hans', room: 0.15}),
  sound('owl', 'Ugle', 1.4, owl(0), {holiday: 'Halloween', room: 0.4}),
  sound('bats', 'Flagermus', 0.8, range(7, i => [note(i * 0.065, 'sine', 3900 - (i % 3) * 420, 0.045, 0.9 - i * 0.08, 2700), note(i * 0.065, 'puff', 500, 0.04, 0.7)]), {holiday: 'Halloween', room: 0.4}),
  sound('boo', 'Bøh', 1.4, [note(0, 'ghost', 'D#5', 1.1, 1, 'A4'), note(0, 'ghost', 'A4', 1.1, 0.5, 'D#4')], {holiday: 'Halloween', room: 0.5})
]

/** By what they are for: 'incoming' when someone calls, 'outgoing' while we wait for an answer, and 'message'. The first is the one to begin with. */
export const SOUNDS = {incoming, outgoing, message}

/** The chosen sound, or the first one if it isn't there any more. */
export const soundFor = (kind, id) => SOUNDS[kind].find(s => s.id === id) ?? SOUNDS[kind][0]

// ---------- Playing them ----------

/** Noise that is the same every time, between -1 and 1. */
const noise = (context, seconds) => {
  const buffer = context.createBuffer(1, Math.ceil(seconds * context.sampleRate), context.sampleRate)
  const data = buffer.getChannelData(0)
  let seed = 1
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 48271) % 2147483647
    data[i] = (seed / 2147483647) * 2 - 1
  }
  return buffer
}

const playNote = (context, out, hiss, {at, on, pitch, length, volume, to}) => {
  const {parts = [[1, 1, 1]], type = 'sine', attack = 0.004, hold = false, waver, dull, noise: filter} = INSTRUMENTS[on]
  const slide = (param, times) => {
    param.setValueAtTime(pitch * times, at)
    if (to) param.exponentialRampToValueAtTime(to * times, at + length)
  }
  for (const [times, loudness, share] of parts) {
    if (pitch * times > context.sampleRate / 2.2) continue
    const end = at + Math.max(length * share, attack + 0.02)
    const peak = volume * loudness
    const gain = new GainNode(context, {gain: 0})
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(peak, at + attack)
    if (hold) {
      const release = Math.min(0.12, (end - at - attack) / 2)
      gain.gain.setValueAtTime(peak, end - release)
      gain.gain.linearRampToValueAtTime(0, end)
    } else gain.gain.exponentialRampToValueAtTime(peak / 1000, end)
    let source
    if (filter) {
      source = new AudioBufferSourceNode(context, {buffer: hiss, loop: true})
      const band = new BiquadFilterNode(context, {type: filter, Q: filter === 'bandpass' ? 2 : 0.7})
      slide(band.frequency, 1)
      source.connect(band).connect(gain)
    } else {
      source = new OscillatorNode(context, {type})
      slide(source.frequency, times)
      if (waver) {
        const wave = new OscillatorNode(context, {frequency: waver[0]})
        wave.connect(new GainNode(context, {gain: pitch * times * waver[1]})).connect(source.frequency)
        wave.start(at)
        wave.stop(end)
      }
      if (dull) source.connect(new BiquadFilterNode(context, {type: 'lowpass', frequency: pitch * dull})).connect(gain)
      else source.connect(gain)
    }
    gain.connect(out)
    // Noise that begins at another place each time doesn't sound like the same one again.
    if (filter) source.start(at, (at * 7.3) % 1)
    else source.start(at)
    source.stop(end)
  }
}

const WINDOW = 0.3 // seconds; about how long the ear takes to judge how loud something is
/** How loud the loudest part sounds. Deep tones count less, as small speakers hardly play them. */
export const loudnessOf = (data, rate) => {
  const keep = Math.exp((-2 * Math.PI * 300) / rate)
  const size = Math.round((WINDOW * rate) / 6)
  const blocks = []
  let [last, high, sum] = [0, 0, 0]
  for (let i = 0; i < data.length; i++) {
    high = keep * (high + data[i] - last)
    last = data[i]
    sum += high * high
    if ((i + 1) % size === 0) {
      blocks.push(sum)
      sum = 0
    }
  }
  let most = 0
  for (let i = 0; i < blocks.length; i++) most = Math.max(most, blocks.slice(i, i + 6).reduce((a, b) => a + b, 0))
  return Math.sqrt(most / (size * 6))
}

const LOUDNESS = 0.07 // the same for all, so changing the sound doesn't change the volume
const PEAK = 0.6
const FADE = 0.04

/** Makes the sound ready to play, as an AudioBuffer of exactly its length. */
export const renderSound = async ({length, notes, room}, sampleRate = 48000) => {
  const context = new OfflineAudioContext(1, Math.round(length * sampleRate), sampleRate)
  const out = new GainNode(context)
  const hiss = noise(context, 2)
  out.connect(context.destination)
  if (room) {
    const echo = noise(context, 1.3)
    const data = echo.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] *= (1 - i / data.length) ** 4
    out.connect(new ConvolverNode(context, {buffer: echo})).connect(new GainNode(context, {gain: room * 1.6})).connect(context.destination)
  }
  for (const n of notes) playNote(context, out, hiss, n)
  const buffer = await context.startRendering()
  const data = buffer.getChannelData(0)
  const peak = data.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
  const level = Math.min(LOUDNESS / loudnessOf(data, sampleRate), PEAK / peak)
  const fade = FADE * sampleRate
  for (let i = 0; i < data.length; i++) data[i] *= level * Math.min(1, (data.length - 1 - i) / fade)
  return buffer
}
