// Runs five real copies of OpenCall that make a group, write in it and use its call.
import assert from 'node:assert/strict'
import {pause, shot, speech, until, withApps, writeSound} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

const sound = await writeSound(6, speech)
const count = (p, selector) => p.page.locator(selector).count()

await withApps(async ({launch}) => {
  const all = await Promise.all(['Anna', 'Bo', 'Carl', 'Dina', 'Erik'].map(name => launch(name, {sound})))
  const [anna, bo, carl, dina, erik] = all
  for (const p of [bo, carl, dina, erik]) await addEachOther(anna, p)
  await until('Anna knows that everyone has the new version', async () => {
    await anna.page.click('#new-group')
    const free = await count(anna, '#group-people input:enabled')
    if (free < 4) await anna.page.click('#grouper [data-close]')
    return free === 4
  })

  // ---------- Making a group ----------
  const row = p => p.page.locator('#groups button.contact')
  await anna.page.fill('#group-name', 'Filmklubben')
  for (const name of ['Bo', 'Carl', 'Dina', 'Erik']) await anna.page.locator('#group-people label', {hasText: name}).locator('input').check()
  await shot(anna, 'g1-new-group')
  await anna.page.click('#create-group')
  for (const p of [bo, carl, dina, erik]) await row(p).filter({hasText: 'Filmklubben'}).click()
  console.log('ok   everyone has the group')
  await until('Anna sees who is online', async () => /5 medlemmer · 4 andre online/.test(await anna.page.textContent('#talk-status')))

  // ---------- Writing ----------
  const last = p => p.page.locator('.message').last()
  const say = async (p, text) => {
    await p.page.fill('#text', text)
    await p.page.press('#text', 'Enter')
  }
  await bo.page.locator('#text').pressSequentially('Hvad skal vi se i aften, @a')
  await until('others see that Bo is writing', async () => (await carl.page.textContent('#typing')) === 'Bo skriver…')
  await until('Anna is suggested', () => bo.page.isVisible('#mentions'))
  // What the page sees when another window comes to the front. The field still has the cursor when Bo is back.
  await bo.page.$eval('#text', el => el.dispatchEvent(new FocusEvent('blur')))
  await bo.page.waitForTimeout(400)
  assert.ok(await bo.page.isVisible('#mentions'), 'and still is after looking at another window')
  await bo.page.press('#text', 'Enter')
  assert.equal(await bo.page.inputValue('#text'), 'Hvad skal vi se i aften, @Anna ')
  await bo.page.press('#text', 'Enter')
  for (const p of [anna, carl]) await until(`${p.name} sees that Bo wrote it`, async () => (await last(p).locator('.who-wrote').textContent()) === 'Bo')
  await until('Anna is mentioned', async () => (await count(anna, '.mention.you')) === 1)
  await until('everyone has it', async () => (await last(bo).locator('small').textContent()).includes('Leveret'))

  const tool = async (p, message, title) => {
    await message.hover()
    await message.locator(`.tools [title="${title}"]`).click()
  }
  await tool(anna, last(anna), 'Svar')
  await say(anna, 'Den nye **Dune**! ||Paul dør||')
  await until('Carl sees what Anna answers', async () => (await last(carl).locator('.quoted').textContent()).startsWith('Bo'))
  assert.equal(await last(carl).locator('strong').textContent(), 'Dune')
  await tool(carl, last(carl), 'Reagér')
  await carl.page.locator('#quick-react button').first().click()
  await tool(dina, last(dina), 'Reagér')
  await dina.page.locator('#quick-react button').first().click()
  await until('reactions are counted', async () => (await last(erik).locator('.reactions b').textContent()) === '2')

  await say(carl, 'Jeg har popkron')
  await until('Carl sees his own message', async () => (await last(carl).textContent()).includes('popkron'))
  await carl.page.press('#text', 'ArrowUp')
  assert.equal(await carl.page.inputValue('#text'), 'Jeg har popkron')
  await carl.page.fill('#text', 'Jeg har popcorn 🍿')
  await carl.page.press('#text', 'Enter')
  await until('Carl corrects a mistake', async () => (await last(anna).textContent()).includes('popcorn') && (await last(anna).textContent()).includes('Redigeret'))
  await say(dina, 'Forkert chat')
  await tool(dina, last(dina), 'Mere')
  await shot(dina, 'g2-menu')
  await dina.page.locator('#menu button', {hasText: 'Slet for alle'}).click()
  await until('Dina can take a message back', async () => (await last(anna).textContent()).includes('Beskeden er slettet'))
  await say(erik, '🎉')
  await until('only an emoji is shown large', async () => (await count(anna, '.message p.large')) === 1)
  await anna.page.click('#emoji')
  await anna.page.fill('#emoji-search', 'pizza')
  await anna.page.locator('#emoji-grid button').first().click()
  assert.equal(await anna.page.inputValue('#text'), '🍕')
  await anna.page.fill('#text', '')
  await shot(anna, 'g3-chat')

  await anna.page.keyboard.press('Control+f')
  await anna.page.fill('#find-words', 'skal se')
  await until('Anna finds a message', async () => (await count(anna, '#found button')) === 1)
  await shot(anna, 'g4-search')
  await anna.page.locator('#found button').click()
  await until('and is taken to it', async () => (await count(anna, '.message.found')) === 1)

  // ---------- The group's call ----------
  const others = p => count(p, '.peer.person')
  const inCall = async p => (await count(p, 'body.calling')) === 1
  await Promise.all([anna.page.click('#ring'), bo.page.click('#ring')])
  await until('two who start it at the same moment end together', async () => (await others(anna)) === 1 && (await others(bo)) === 1, 45000)
  await until('Carl sees who is in it', async () => (await count(carl, '.inside .avatar')) === 2)
  await shot(carl, 'g5-someone-in-call')
  await carl.page.click('.inside .join')
  await until('Carl walks in', async () => (await others(carl)) === 2)
  await dina.page.click('.inside .join')
  await until('Dina walks in', async () => (await others(dina)) === 3)

  await anna.page.click('#invite')
  await anna.page.locator('#invitees label', {hasText: 'Erik'}).locator('input').check()
  await anna.page.click('#invite-ring')
  await until('Erik sees that it is about the group', async () => (await erik.page.textContent('#incoming-text')).includes('Filmklubben'))
  await shot(erik, 'g6-incoming')
  await erik.page.click('#answer')
  for (const p of all) await until(`${p.name} is together with four others`, async () => (await others(p)) === 4 && !(await count(p, '.guest')))
  for (const p of [anna, erik]) {
    await until(`${p.name} hears all four`, () => p.page.evaluate(() => {
      window.heard ??= new Set()
      for (const t of document.querySelectorAll('.peer.person.speaking')) window.heard.add(t.dataset.key)
      return window.heard.size === 4
    }))
  }
  await until('nobody else can be asked in', async () => {
    await anna.page.click('#invite')
    return (await anna.page.textContent('#notice')).includes('højst være 5')
  })
  const crew = (p, name) => p.page.locator('#crew .contact', {hasText: name})
  await until('the members are beside the chat, and it says that all are in the call', async () => (await count(anna, '#crew .contact')) === 5 && (await count(anna, '#crew .on')) === 5)
  assert.ok(await anna.page.evaluate(() => {
    const list = document.querySelector('#messages')
    return list.scrollHeight - list.scrollTop - list.clientHeight < 2
  }), 'the newest messages can still be seen under the call')
  await bo.page.click('#toggle-screen')
  await bo.page.locator('#share:enabled').click()
  await until('and who is sharing a screen', async () => (await crew(anna, 'Bo').textContent()).includes('Deler skærm') && (await crew(bo, 'Bo').textContent()).includes('Deler skærm'))
  await shot(anna, 'g7-screen')
  await bo.page.click('#toggle-screen')
  await until('until it stops', async () => (await crew(anna, 'Bo').textContent()).includes('I opkald'))
  await anna.page.click('#toggle-crew')
  assert.equal(await anna.page.isVisible('#crew'), false)
  await anna.page.click('#toggle-crew')
  for (const p of [bo, carl]) await p.page.click('#toggle-cam')
  await until('Anna sees two cameras', () => anna.page.$$eval('.peer.person video', vs => vs.filter(v => v.videoWidth > 0).length === 2))
  await shot(anna, 'g7-five')
  await anna.page.locator('.peer.person', {hasText: 'Bo'}).hover()
  await anna.page.locator('.peer.person', {hasText: 'Bo'}).locator('[title^="Skjul"]').click()
  await until('Bo stops sending what Anna has hidden', async () => {
    const tile = anna.page.locator('.peer.person', {hasText: 'Bo'})
    return (await tile.textContent()).includes('Skjult') && !(await count(anna, '#stage .tile'))
  })

  // ---------- Leaving and coming back ----------
  await dina.page.click('#leave')
  await until('the call goes on without Dina', async () => (await others(anna)) === 3 && !(await inCall(dina)))
  await dina.page.fill('#text', 'Et øjeblik')
  await until('Dina sees that they are still in it', async () => (await count(dina, '.inside .avatar')) === 4)
  await dina.page.click('.inside .join')
  await until('Dina comes back', async () => (await others(dina)) === 4 && (await others(anna)) === 4, 45000)
  assert.equal(await dina.page.inputValue('#text'), 'Et øjeblik')

  await anna.page.click('#talk-more')
  await anna.page.locator('#menu button', {hasText: 'Medlemmer'}).click()
  await shot(anna, 'g8-members')
  await anna.page.locator('#member-list li', {hasText: 'Erik'}).locator('.icon').click()
  await anna.page.click('#members [data-close]')
  await until('Erik is taken out of the group and its call', async () => !(await inCall(erik)) && (await others(anna)) === 3)
  await until('and can only read', () => erik.page.isVisible('#no-write'))
  for (const p of [bo, carl, dina]) await p.page.click('#leave')
  await until('Anna can stay and wait', async () => (await inCall(anna)) && (await anna.page.isVisible('#waiting-group')))
  await shot(anna, 'g9-waiting')
  await anna.page.click('#leave')
  await until('the group shows no call when all have left', async () => (await count(bo, '.inside')) === 0)

  // ---------- Quiet ----------
  await bo.page.click('#talk-more')
  await bo.page.locator('#menu button', {hasText: 'Slå notifikationer fra'}).click()
  await bo.page.locator('#contacts button.contact').click()
  await carl.page.fill('#text', 'Er I der?')
  await carl.page.press('#text', 'Enter')
  await until('a muted group does not count in the title', async () => (await row(bo).locator('.badge').textContent()) === '1' && (await bo.page.title()) === 'OpenCall')
  await bo.page.click('#open-settings')
  await bo.page.check('#set-busy')
  await bo.page.click('#settings [data-close]')
  await until('Anna sees that Bo does not want to be disturbed', async () => (await count(anna, '#contacts .online.busy')) === 1)
  await pause(200)
  await dina.page.click('#talk-more')
  await dina.page.locator('#menu button', {hasText: 'Forlad gruppen'}).click()
  await dina.page.click('#remove')
  await until('Dina leaves the group', async () => (await count(dina, '#groups button.contact')) === 0 && (await anna.page.textContent('#talk-status')).startsWith('3 medlemmer'))
})
