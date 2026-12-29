import {cleanEmoji} from './changes.js'
import {cleanColour, cleanMotion, cleanStyle} from './looks.js'

const CLOCK_MAX = 1e12
export const MAX_MEMBERS = 10
export const MAX_ABOUT = 140

export const isGroup = key => typeof key === 'string' && key.startsWith('g:')
const isKey = key => /^[0-9a-f]{64}$/.test(key)
const cleanName = raw => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)

/**
 * A group's name and members, without anyone being in charge of them. Every part carries a clock that goes up when it
 * is changed, and the one with the highest clock wins. Everyone therefore ends with the same group, whatever order the
 * changes arrive in, and the group can simply be sent along with every message.
 *
 * {key: 'g:<uuid>', name: {v, c, by}, members: {<key>: {in, name, c, by}}, look: {<part>: {v, c, by}}}
 *
 * `look` is only there when someone has made the group look like something, and holds only the parts that have been
 * changed. Versions before 0.10.0 leave it out of what they send, which changes nothing for the others. The picture
 * itself is too large to go with every message, so `look` only has its fingerprint.
 */
const cleanFace = raw => (/^[0-9a-f]{64}$/.test(raw?.id) ? {id: raw.id, motion: cleanMotion(raw.motion)} : null)
const cleanAbout = raw => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_ABOUT)
/** What a group can be given: how to clean each part, which also says what it is when nobody has chosen it. */
const LOOK = {face: cleanFace, style: cleanStyle, about: cleanAbout, colour: cleanColour, emoji: raw => cleanEmoji([raw])[0] ?? ''}

/** {face: {id, motion}, style, about, colour, emoji}, whether or not anyone has chosen them. */
export const lookOfGroup = ({look}) => Object.fromEntries(Object.entries(LOOK).map(([part, clean]) => [part, look?.[part] ? look[part].v : clean()]))

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/** Changes the parts that are given, and leaves alone those that are the same as before. */
export const setGroupLook = (group, parts, by) => {
  const now = lookOfGroup(group)
  const look = {}
  for (const [part, clean] of Object.entries(LOOK)) {
    const old = group.look?.[part]
    const v = part in parts ? clean(parts[part]) : now[part]
    if (!same(v, now[part])) look[part] = {v, c: (old?.c ?? 0) + 1, by}
    else if (old) look[part] = old
  }
  return Object.keys(look).length ? {...group, look} : group
}

/** The fingerprint of a picture. Whoever sends it to us, it can only be the one that was chosen. */
export const pictureId = async picture =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(picture)))].map(b => b.toString(16).padStart(2, '0')).join('')

export const newGroup = (name, me, others) => {
  const by = me.key
  const members = Object.fromEntries([me, ...others].map(p => [p.key, {in: true, name: cleanName(p.name), c: 1, by}]))
  return {key: `g:${crypto.randomUUID()}`, name: {v: cleanName(name), c: 1, by}, members}
}

const wins = (a, b) => {
  if (!b) return true
  if (a.c !== b.c) return a.c > b.c
  return JSON.stringify(a) > JSON.stringify(b)
}

/** Combines two versions of the same group. The order makes no difference. */
export const mergeGroups = (a, b) => {
  const members = {...a.members}
  for (const [key, member] of Object.entries(b.members)) if (wins(member, members[key])) members[key] = member
  const look = {}
  for (const part of Object.keys(LOOK)) {
    const [x, y] = [a.look?.[part], b.look?.[part]]
    if (x || y) look[part] = y && wins(y, x) ? y : x
  }
  return {key: a.key, name: wins(b.name, a.name) ? b.name : a.name, members, ...(Object.keys(look).length && {look})}
}

export const setGroupName = (group, name, by) => ({...group, name: {v: cleanName(name), c: group.name.c + 1, by}})
export const setMember = (group, person, present, by) => {
  const old = group.members[person.key]
  return {...group, members: {...group.members, [person.key]: {in: present, name: cleanName(person.name) || old?.name || '', c: (old?.c ?? 0) + 1, by}}}
}

export const membersOf = group => Object.keys(group.members).filter(k => group.members[k].in).sort()

/** Only the part that is sent to others. */
export const shareable = ({key, name, members, look}) => ({key, name, members, ...(look && {look})})

/** A group as it came from another person's program, or null if it makes no sense. */
export const cleanGroup = raw => {
  const clock = c => Number.isSafeInteger(c) && c > 0 && c < CLOCK_MAX
  if (!/^g:[0-9a-f-]{36}$/.test(raw?.key) || !clock(raw.name?.c) || !isKey(raw.name.by) || typeof raw.members !== 'object') return null
  const members = {}
  for (const [key, m] of Object.entries(raw.members ?? {}).slice(0, 100)) {
    if (!isKey(key) || !clock(m?.c) || !isKey(m.by)) return null
    members[key] = {in: m.in === true, name: cleanName(m.name), c: m.c, by: m.by}
  }
  const look = {}
  // A look that makes no sense mustn't stand in the way of the message.
  for (const [part, clean] of Object.entries(LOOK)) {
    const {v, c, by} = raw.look?.[part] ?? {}
    if (clock(c) && isKey(by)) look[part] = {v: clean(v), c, by}
  }
  return {key: raw.key, name: {v: cleanName(raw.name.v), c: raw.name.c, by: raw.name.by}, members, ...(Object.keys(look).length && {look})}
}
