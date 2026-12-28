import {icons} from './icons.js'
import {nameOf} from './talk.js'
import {$, make, notify} from './ui.js'

const number = new Intl.NumberFormat('da', {maximumFractionDigits: 1})
export const sizeText = bytes => {
  for (const [unit, size] of [['GB', 1e9], ['MB', 1e6], ['kB', 1e3]]) if (bytes >= size) return `${number.format(bytes / size)} ${unit}`
  return `${bytes} byte`
}

/** The list of files we offer, and files offered to us. */
export class FilesView {
  #files
  #people
  #rows = new Map()

  constructor({files, people, pick, back}) {
    this.#files = files
    this.#people = people
    $('files-back').innerHTML = icons.back
    $('files-back').onclick = back
    $('share-file').onclick = () => $('any-file').click()
    $('any-file').onchange = () => {
      const picked = [...$('any-file').files]
      $('any-file').value = ''
      if (picked.length) pick(picked)
    }
    files.addEventListener('change', () => this.render())
    people.addEventListener('change', () => this.render())
    this.render()
  }

  get open() {
    return $('home-inner').classList.contains('filing')
  }

  render() {
    const {unseen} = this.#files
    const badge = $('open-files').querySelector('.badge')
    badge.hidden = !unseen
    badge.textContent = String(unseen)
    if (!this.open) return
    if (unseen && document.hasFocus() && $('files').offsetParent) this.#files.markSeen()
    const theirs = this.#files.list('share', false)
    const mine = this.#files.list('share', true)
    this.#fill($('files-theirs'), theirs, f => this.#theirs(f))
    this.#fill($('files-mine'), mine, f => this.#mine(f))
    $('files-theirs').parentElement.hidden = !theirs.length
    $('files-mine').parentElement.hidden = !mine.length
    $('no-files').hidden = theirs.length + mine.length > 0
  }

  // Rows stay in place while a download counts up, so a button isn't replaced just as it is clicked.
  #fill(list, files, describe) {
    const rows = files.map(file => {
      let row = this.#rows.get(file.id)
      if (!row) {
        row = make('li', 'file')
        const icon = make('span', 'file-icon')
        icon.innerHTML = icons.file
        const lines = make('span', 'lines')
        lines.append(make('b'), make('small'))
        row.append(icon, lines, make('span', 'file-actions'))
        row.append(Object.assign(make('progress'), {max: 1}))
        this.#rows.set(file.id, row)
      }
      const {status, actions, part} = describe(file)
      row.querySelector('b').textContent = row.querySelector('b').title = file.name
      row.querySelector('small').textContent = status
      const bar = row.querySelector('progress')
      bar.hidden = part === undefined
      bar.value = part ?? 0
      bar.setAttribute('aria-label', `Henter ${file.name}`)
      const look = actions.map(a => a[0]).join()
      const buttons = row.querySelector('.file-actions')
      if (buttons.dataset.look !== look) {
        buttons.dataset.look = look
        buttons.replaceChildren(...actions.map(([text, act, cls = '']) => Object.assign(make('button', cls, text), {type: 'button', onclick: act})))
      }
      return row
    })
    if (rows.length !== list.children.length || rows.some((r, i) => list.children[i] !== r)) list.replaceChildren(...rows)
  }

  #names(keys) {
    return new Intl.ListFormat('da').format(keys.filter(k => this.#people.contacts.has(k)).map(k => nameOf(this.#people.contacts.get(k))))
  }

  #mine(file) {
    if (file.state === 'done') {
      return {status: `${sizeText(file.size)} · Hentet af ${file.to.length > 1 ? 'alle' : this.#names(file.to)} · Deles ikke længere`, actions: [['Fjern', () => this.#files.dismiss(file.id), 'link']]}
    }
    const status = [sizeText(file.size), `Deles med ${this.#names(file.to)}`]
    if (file.got.length) status.push(`Hentet af ${this.#names(file.got)}`)
    return {status: status.join(' · '), actions: [['Stop deling', () => this.#files.stopSharing(file.id)]]}
  }

  #theirs(file) {
    const files = this.#files
    const contact = this.#people.contacts.get(file.contact)
    const name = contact ? nameOf(contact) : 'Ukendt'
    const online = this.#people.online(file.contact)
    const from = `Fra ${name} · ${sizeText(file.size)}`
    const drop = ['Fjern', () => files.dismiss(file.id), 'link']
    const fetch = text => [text, () => files.download(file.id), 'primary']
    if (file.state === 'have') {
      const show = async () => (await files.show(file.id)) || notify('Filen er flyttet eller slettet fra mappen med overførsler.')
      return {status: `${from} · Hentet`, actions: [drop, ['Vis i mappe', show]]}
    }
    if (file.state === 'gone') return {status: `${from} · Deles ikke længere`, actions: [drop, ['Prøv igen', () => files.download(file.id)]]}
    if (file.state === 'offered') return {status: online ? from : `${from} · Kan hentes, når ${name} er online`, actions: [drop, fetch('Hent')]}
    const now = files.progress.get(file.id)
    const stop = ['Stop', () => files.pause(file.id)]
    if (now) return {status: `${sizeText(now.bytes)} af ${sizeText(file.size)}${now.speed ? ` · ${sizeText(now.speed)}/s` : ''}`, part: now.bytes / file.size, actions: [stop]}
    const waiting = !online ? `Hentes, når ${name} er online` : files.struggling(file.id) ? 'Kan ikke få direkte forbindelse. Prøver igen' : 'Venter på forbindelse…'
    return {status: `${from} · ${waiting}`, actions: [stop]}
  }
}
