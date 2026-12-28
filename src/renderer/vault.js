// Encryption of what is kept on this computer, and of backups. Everything is AES-256-GCM.
const utf8 = new TextEncoder()
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const KEY_LENGTH = 24 // about 119 bits, so a recovery key can't be guessed
const MAGIC = utf8.encode('OPENCALL-BACKUP1')

const deriveKey = async (secret, purpose, salt = new Uint8Array()) =>
  crypto.subtle.deriveKey(
    {name: 'HKDF', hash: 'SHA-256', salt, info: utf8.encode(`opencall ${purpose}`)},
    await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']),
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt']
  )

/** Locks values with a key made from the profile's secret, which Windows keeps encrypted. */
export const openVault = async secret => {
  const key = await deriveKey(secret, 'conversations')
  return {
    lock: async (value, label) => {
      const text = JSON.stringify(value) // before the first await, so later changes to the value don't slip in
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: utf8.encode(label)}, key, utf8.encode(text))
      return {iv, data: new Uint8Array(data)}
    },
    unlock: async ({iv, data}, label) =>
      JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: utf8.encode(label)}, key, data)))
  }
}

// ---------- Backups ----------

export const newRecoveryKey = () => {
  let key = ''
  while (key.length < KEY_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1))
    if (byte < 248) key += ALPHABET[byte % 31]
  }
  return key.match(/.{4}/g).join('-')
}

/** Returns the key in its standard form, or null if it can't be one. */
export const parseRecoveryKey = text => {
  const key = text.toLowerCase().replace(/[\s-]/g, '')
  return key.length === KEY_LENGTH && [...key].every(c => ALPHABET.includes(c)) ? key.match(/.{4}/g).join('-') : null
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())

/** The file is: a fixed heading, 16 bytes of salt, 12 bytes of iv, and the encrypted, compressed content. */
export const sealBackup = async (recoveryKey, content) => {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const packed = await pipe(utf8.encode(JSON.stringify(content)), new CompressionStream('gzip'))
  const key = await deriveKey(utf8.encode(recoveryKey), 'backup', salt)
  const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: MAGIC}, key, packed)
  return new Uint8Array(await new Blob([MAGIC, salt, iv, data]).arrayBuffer())
}

/** Returns the content. Throws 'not-a-backup' or 'wrong-key'. */
export const openBackup = async (recoveryKey, bytes) => {
  if (bytes.length < 60 || !MAGIC.every((b, i) => bytes[i] === b)) throw new Error('not-a-backup')
  const key = await deriveKey(utf8.encode(recoveryKey), 'backup', bytes.slice(16, 32))
  let packed
  try {
    packed = await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes.slice(32, 44), additionalData: MAGIC}, key, bytes.slice(44))
  } catch {
    throw new Error('wrong-key')
  }
  return JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream('gzip'))))
}
