const CLOCK_MAX = 1e12
export const MAX_MEMBERS = 10

export const isGroup = key => typeof key === 'string' && key.startsWith('g:')
const isKey = key => /^[0-9a-f]{64}$/.test(key)
const cleanName = raw => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)

/**
 * A group's name and members, without anyone being in charge of them. Every part carries a clock that goes up when it
 * is changed, and the one with the highest clock wins. Everyone therefore ends with the same group, whatever order the
 * changes arrive in, and the group can simply be sent along with every message.
 *
 * {key: 'g:<uuid>', name: {v, c, by}, members: {<key>: {in, name, c, by}}}
 */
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
  return {key: a.key, name: wins(b.name, a.name) ? b.name : a.name, members}
}

export const setGroupName = (group, name, by) => ({...group, name: {v: cleanName(name), c: group.name.c + 1, by}})
export const setMember = (group, person, present, by) => {
  const old = group.members[person.key]
  return {...group, members: {...group.members, [person.key]: {in: present, name: cleanName(person.name) || old?.name || '', c: (old?.c ?? 0) + 1, by}}}
}

export const membersOf = group => Object.keys(group.members).filter(k => group.members[k].in).sort()

/** Only the part that is sent to others. */
export const shareable = ({key, name, members}) => ({key, name, members})

/** A group as it came from another person's program, or null if it makes no sense. */
export const cleanGroup = raw => {
  const clock = c => Number.isSafeInteger(c) && c > 0 && c < CLOCK_MAX
  if (!/^g:[0-9a-f-]{36}$/.test(raw?.key) || !clock(raw.name?.c) || !isKey(raw.name.by) || typeof raw.members !== 'object') return null
  const members = {}
  for (const [key, m] of Object.entries(raw.members ?? {}).slice(0, 100)) {
    if (!isKey(key) || !clock(m?.c) || !isKey(m.by)) return null
    members[key] = {in: m.in === true, name: cleanName(m.name), c: m.c, by: m.by}
  }
  return {key: raw.key, name: {v: cleanName(raw.name.v), c: raw.name.c, by: raw.name.by}, members}
}
