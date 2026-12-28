// Goes from an older OpenCall to this one with the same profile, and lets the two versions meet.
// OLD is a folder with the older version, built: git worktree add ../old <tag>, then npm ci and npm run build there.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {shot, speech, tempFolder, until, withApps, writeSound} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

const from = process.env.OLD
const sound = await writeSound(6, speech)
await withApps(async ({launch}) => {
  const folder = await tempFolder()
  const picture = join(folder, 'billede.png')
  const shared = join(folder, 'noter.txt')
  const saved = join(folder, 'kopi.ocbackup')
  await writeFile(shared, 'Hej')

  let [anna, bo] = await Promise.all([launch('Anna', {from, sound}), launch('Bo', {from, sound})])
  console.log('     old version:', await anna.page.evaluate(() => window.desktop.env().then(e => e.version)))
  await anna.page.screenshot({path: picture})
  await addEachOther(anna, bo)
  const row = p => p.page.locator('#contacts button.contact')
  const say = async (p, text) => {
    await p.page.fill('#text', text)
    await p.page.press('#text', 'Enter')
  }
  for (const p of [anna, bo]) await row(p).click()
  await say(anna, 'Fra den gamle version')
  await say(bo, 'Svar fra den gamle')
  await until('the old versions have talked', async () => (await anna.page.locator('.message.theirs').count()) === 1)
  await anna.page.setInputFiles('#chat-file', picture)
  await anna.page.click('#send')
  await until('and sent a picture', async () => (await bo.page.locator('.photo img').count()) === 1)
  await bo.page.setInputFiles('#chat-file', shared)
  await anna.page.click('#open-files')
  await until('and offered a file', async () => (await anna.page.locator('#files-theirs li').count()) === 1)
  await anna.page.click('#open-settings')
  await anna.page.click('#tab-media')
  await anna.page.uncheck('#set-noise')
  await anna.page.click('#tab-files')
  await anna.page.selectOption('#set-days', '90')
  await anna.app.evaluate(({dialog}, file) => (dialog.showSaveDialog = async () => ({canceled: false, filePath: file})), saved)
  await anna.page.click('#open-backup')
  await anna.page.waitForSelector('#backup[open]') // the key is made and saved first
  const key = await anna.page.inputValue('#recovery-key')
  await anna.page.click('#save-backup')
  await until('and saved a backup', async () => (await anna.page.textContent('#backup-status')).includes('Senest gemt'))
  await anna.app.close()

  // ---------- Only Anna updates ----------
  anna = await launch('Anna', {folder: anna.profile, sound})
  await until('the news are shown once', () => anna.page.isVisible('#news[open]'))
  await shot(anna, 'u1-news')
  await anna.page.click('#news [data-close]')
  await row(anna).click()
  await until('the contact and all messages are still there', async () => (await anna.page.locator('.message').count()) === 3 && (await anna.page.textContent('#messages')).includes('Svar fra den gamle'))
  await until('the picture too', () => anna.page.locator('.photo img').evaluate(i => i.naturalWidth > 0))
  await anna.page.click('#open-settings')
  await anna.page.click('#tab-media')
  assert.deepEqual([await anna.page.inputValue('#set-noise'), await anna.page.inputValue('#set-days')], ['off', '90'])
  await anna.page.click('#settings [data-close]')
  await until('Bo is online for the new version', async () => (await anna.page.textContent('#talk-status')) === 'Online')
  await say(anna, 'Fra den **nye** version')
  await row(bo).click()
  await until('the old version gets it', async () => (await bo.page.locator('.message.theirs').last().textContent()).includes('Fra den **nye** version'))
  await say(bo, 'Og tilbage')
  await until('and answers', async () => (await anna.page.locator('.message.theirs').last().textContent()).includes('Og tilbage'))
  await anna.page.locator('.message.theirs').last().hover()
  await anna.page.locator('.message.theirs').last().locator('[title="Reagér"]').click()
  await anna.page.locator('#quick-react button').first().click()
  await until('Anna is told what Bo needs for the new things', async () => (await anna.page.textContent('#notice')).includes('Bo skal opdatere OpenCall først'))
  await anna.page.click('#new-group')
  assert.equal(await anna.page.locator('#group-people input:disabled').count(), 1)
  await anna.page.click('#grouper [data-close]')
  await anna.page.click('#open-files')
  await anna.page.locator('#files-theirs button', {hasText: 'Hent'}).click()
  await until('a file offered to the old version can be fetched by the new', async () => (await anna.page.textContent('#files-theirs')).includes('Hentet'))

  await row(anna).click()
  for (const [caller, other] of [[anna, bo], [bo, anna]]) {
    await caller.page.click('#ring-video')
    await other.page.click('#answer-video')
    for (const p of [anna, bo]) {
      await until(`${p.name} sees and hears the other version`, () => p.page.evaluate(async () => {
        for (let i = 0; i < 20; i++) {
          if (document.querySelector('.peer.person.speaking') && document.querySelector('.peer.person video')?.videoWidth) return true
          await new Promise(r => setTimeout(r, 100))
        }
        return false
      }))
    }
    await caller.page.click('#leave')
    await until('the call ends', async () => !(await other.page.locator('body.calling').count()))
  }

  // ---------- Bo updates as well ----------
  await bo.app.close()
  bo = await launch('Bo', {folder: bo.profile, sound})
  await bo.page.click('#news [data-close]')
  await until('now they can have a group', async () => {
    await anna.page.click('#new-group')
    const free = await anna.page.locator('#group-people input:enabled').count()
    if (!free) await anna.page.click('#grouper [data-close]')
    return free === 1
  })
  await anna.page.fill('#group-name', 'Os to')
  await anna.page.locator('#group-people input').check()
  await anna.page.click('#create-group')
  await until('Bo is in it', async () => (await bo.page.locator('#groups button.contact').count()) === 1)
  await anna.app.close()

  // ---------- A backup from the old version ----------
  const page = (await launch('Ny')).page
  await page.click('#me')
  await page.click('#profile-restore')
  await page.setInputFiles('#restore-file', saved)
  await page.fill('#restore-key', key)
  await page.click('#restore-start')
  await page.waitForSelector('#contacts button.contact')
  await page.locator('#contacts button.contact').click()
  await until('a backup from the old version can be opened', async () => (await page.textContent('#messages')).includes('Fra den gamle version'))
})
