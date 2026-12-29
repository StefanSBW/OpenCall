const MAX_REACTIONS = 10

export const cleanEmoji = raw => [...new Set(Array.isArray(raw) ? raw : [])].filter(e => typeof e === 'string' && e && e.length <= 24 && !/[\s\w<>]/.test(e)).slice(0, MAX_REACTIONS)

/** A change to a message, as it came from another person's program. */
export const cleanChange = (act, by, data, at, maxText) => {
  if (act === 'edit' && typeof data?.text === 'string' && data.text.trim()) return {act, by, at, text: data.text.slice(0, maxText)}
  if (act === 'delete') return {act, by, at}
  if (act === 'react') return {act, by, at, list: cleanEmoji(data?.list)}
  return null
}

/**
 * Applies an edit, a deletion or a person's reactions to a message. The newest edit and the newest set of reactions
 * win, and a deletion always does, so it doesn't matter in which order they arrive.
 */
export const applyChange = (message, change) => {
  if (message.kind === 'deleted') return message
  if (change.act === 'delete') return {id: message.id, contact: message.contact, from: message.from, mine: message.mine, at: message.at, status: message.status, to: message.to, got: message.got, kind: 'deleted'}
  if (change.act === 'edit') {
    if (message.kind !== 'text' || change.at <= (message.edited ?? 0)) return message
    return {...message, text: change.text, edited: change.at}
  }
  if (message.kind !== 'text' && message.kind !== 'picture') return message
  if (change.at <= (message.reactions?.[change.by]?.at ?? 0)) return message
  return {...message, reactions: {...message.reactions, [change.by]: {at: change.at, list: change.list}}}
}

/** [emoji, keys] for every reaction, in the order they were first used. */
export const reactionsOf = message => {
  const found = new Map()
  for (const [key, {list}] of Object.entries(message.reactions ?? {}).sort(([, a], [, b]) => a.at - b.at)) {
    for (const emoji of list) found.set(emoji, [...(found.get(emoji) ?? []), key])
  }
  return [...found]
}
