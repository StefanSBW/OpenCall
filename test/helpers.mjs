export const createProfile = async (page, name) => {
  await page.fill('#welcome-name', name)
  await page.click('#create-profile')
  await page.waitForSelector('#app:not([hidden])')
}

/** One adds the other by contact code, who says yes. */
export const addEachOther = async (a, b) => {
  await b.page.click('#me')
  const code = await b.page.inputValue('#profile-code')
  await b.page.click('#profile [data-close]')
  await a.page.click('#add-contact')
  await a.page.fill('#their-code', code)
  await a.page.click('#add')
  await b.page.locator('.request', {hasText: a.name}).locator('.primary').click({timeout: 60000})
  await a.page.locator('button.contact', {hasText: b.name}).waitFor({timeout: 60000})
}

export const meetInRoom = async (a, b) => {
  await a.page.click('#open-room')
  await a.page.click('#new-code')
  const code = await a.page.inputValue('#code')
  await b.page.click('#open-room')
  await b.page.fill('#code', code)
  await a.page.click('#join')
  await b.page.click('#join')
}

/** A GIF, 80 wide and 40 high, that is red to the left and changes between blue and green to the right. */
export const testGif = frames => {
  const [w, h] = [80, 40]
  const bytes = [...Buffer.from('GIF89a'), w, 0, h, 0, 0x91, 0, 0, 255, 0, 0, 0, 0, 255, 0, 200, 0, 0, 0, 0, 0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]
  for (let f = 0; f < frames; f++) {
    bytes.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, w, 0, h, 0, 0, 2)
    // Without compression: a clear code before every other pixel keeps all codes three bits long.
    let [bits, filled, data] = [0, 0, []]
    const put = code => {
      bits |= code << filled
      filled += 3
      while (filled >= 8) {
        data.push(bits & 255)
        bits >>= 8
        filled -= 8
      }
    }
    for (let i = 0; i < w * h; i++) {
      if (i % 2 === 0) put(4)
      put(i % w < w / 2 ? 0 : 1 + (f % 2))
    }
    put(5)
    data.push(bits & 255)
    while (data.length) {
      const block = data.splice(0, 255)
      bytes.push(block.length, ...block)
    }
    bytes.push(0)
  }
  return Buffer.from([...bytes, 0x3b])
}
