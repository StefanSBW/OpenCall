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
