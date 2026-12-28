// 16 characters from 31 gives about 79 bits, so a room can't be guessed. Look-alikes (0/o, 1/l/i) are left out.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const LENGTH = 16

export const newRoomCode = () => {
  let code = ''
  while (code.length < LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1))
    if (byte < 248) code += ALPHABET[byte % 31]
  }
  return formatRoomCode(code)
}

export const formatRoomCode = code => code.match(/.{1,4}/g).join('-')

/** Returns the code in its standard form, or null if it isn't a valid room code. */
export const parseRoomCode = text => {
  const code = text.toLowerCase().replace(/[\s-]/g, '')
  return code.length === LENGTH && [...code].every(c => ALPHABET.includes(c)) ? formatRoomCode(code) : null
}

/** The room's public name on the relays. It must not reveal the code itself. */
export const roomIdFor = async code => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`opencall-room:${code}`))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
}
