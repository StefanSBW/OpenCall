import {decode, npubEncode} from 'nostr-tools/nip19'
import {decrypt, encrypt, getConversationKey} from 'nostr-tools/nip44'
import {finalizeEvent, generateSecretKey, getPublicKey} from 'nostr-tools/pure'

export const KEPT = 1059 // relays hold these until the receiver is back
export const LIVE = 21059 // relays only pass these on to people who are online

/** A contact code is the person's public key with a checksum, so a typing mistake is caught. */
export const contactCode = key => npubEncode(key)

/** Returns the public key in a contact code, or null if it isn't a valid one. */
export const parseContactCode = text => {
  const [code] = text.toLowerCase().match(/npub1[a-z0-9]+/) ?? []
  if (!code) return null
  try {
    const {type, data} = decode(code)
    return type === 'npub' ? data : null
  } catch {
    return null
  }
}

/**
 * Two layers. The inner one can only be made and read by the two people, which proves who sent it.
 * The outer one is signed with a key used once, so relays see who receives a message but not who sent it.
 */
export const seal = (secret, to, message, {kind, now = Date.now(), days = 1}) => {
  const box = encrypt(JSON.stringify(message), getConversationKey(secret, to))
  const once = generateSecretKey()
  const content = encrypt(JSON.stringify({from: getPublicKey(secret), box}), getConversationKey(once, to))
  const seconds = Math.floor(now / 1000)
  const tags = [['p', to]]
  if (kind === KEPT) tags.push(['expiration', String(seconds + days * 86400)])
  return finalizeEvent({kind, created_at: seconds, tags, content}, once)
}

/** Returns {from, message}, or null if it isn't for us or has been tampered with. */
export const unseal = (secret, event) => {
  try {
    const {from, box} = JSON.parse(decrypt(event.content, getConversationKey(secret, event.pubkey)))
    const message = JSON.parse(decrypt(box, getConversationKey(secret, from)))
    // Our own key could also have made the inner layer, but only we have it. Never accept mail from ourselves.
    if (from === getPublicKey(secret) || typeof message?.type !== 'string') return null
    return {from, message}
  } catch {
    return null
  }
}
