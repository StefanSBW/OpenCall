import {placeBeside} from './emoji.js'
import {icons} from './icons.js'
import {$, make, notify} from './ui.js'

const COLUMNS = 2
const plural = n => (n === 1 ? '1 GIF' : `${n} GIF’er`)
const withoutType = name => name.replace(/\.[a-z0-9]{2,5}$/i, '')
const nameOf = gif => gif.label || withoutType(gif.name)

/** The user's own GIFs, next to the text field. send(gif) is called with the one that is chosen. */
export class GifPanel {
  #files
  #send
  #tiles = new Map() // GIF id → its button, kept while the panel is open so they don't blink when it is redrawn
  #editing = null // the id of the one whose name is being changed

  constructor({files, send}) {
    this.#files = files
    this.#send = send
    $('gif-add').onclick = () => $('gif-file').click()
    $('gif-file').onchange = () => {
      this.add([...$('gif-file').files])
      $('gif-file').value = ''
    }
    $('gif-search').oninput = () => this.#draw()
    $('gif-search').onkeydown = e => {
      if (e.key !== 'Enter' || !$('gif-search').value.trim()) return
      e.preventDefault()
      $('gif-list').querySelector('.gif')?.click()
    }
    const panel = $('gifs')
    const hasFiles = e => e.dataTransfer.types.includes('Files')
    panel.ondragover = e => hasFiles(e) && panel.classList.add('dropping')
    panel.ondragleave = e => !panel.contains(e.relatedTarget) && panel.classList.remove('dropping')
    panel.ondrop = e => {
      panel.classList.remove('dropping')
      this.add([...e.dataTransfer.files])
    }
    panel.addEventListener('toggle', e => {
      if (e.newState === 'open') return
      this.#editing = null
      this.#tiles.clear()
      $('gif-list').replaceChildren() // so they don't go on moving out of sight
    })
  }

  open(anchor) {
    $('gif-search').value = ''
    $('gifs').showPopover()
    this.#draw()
    placeBeside($('gifs'), anchor)
    $('gif-search').focus()
  }

  async add(picked) {
    const count = {added: 0, known: 0}
    const wrong = []
    for (const file of picked) {
      try {
        count[(await this.#files.addGif(file, file.name)) ? 'added' : 'known']++
      } catch (err) {
        console.warn('gif', err.message)
        wrong.push(file.name)
      }
    }
    if (wrong.length) notify(`${wrong.join(', ')} kunne ikke tilføjes. Det skal være en GIF eller WebP på højst 25 MB.`)
    else if (count.known && !count.added) notify(count.known === 1 ? 'Den er allerede i din samling.' : 'De er allerede i din samling.')
    this.#draw()
  }

  #draw() {
    if (!$('gifs').matches(':popover-open')) return
    const all = this.#files.gifs()
    const words = $('gif-search').value.toLocaleLowerCase('da').split(/\s+/).filter(Boolean)
    const found = all.filter(g => words.every(w => nameOf(g).toLocaleLowerCase('da').includes(w)))
    $('gif-search').disabled = !all.length
    $('gif-count').textContent = all.length ? plural(all.length) : ''
    $('gif-none').hidden = found.length > 0
    $('gif-none').textContent = all.length ? 'Ingen af dine GIF’er passer.' : 'Din samling er tom. Træk GIF’er hertil fra en mappe, eller tryk på Tilføj. Du kan også gemme dem, andre sender, under de tre prikker ved beskeden.'
    // Each goes in the column that is shortest so far, so the newest are at the top.
    const columns = Array.from({length: COLUMNS}, () => ({el: make('div'), height: 0}))
    for (const gif of found) {
      const column = columns.reduce((a, b) => (b.height < a.height ? b : a))
      column.el.append(this.#tile(gif))
      column.height += gif.h / gif.w
    }
    $('gif-list').replaceChildren(...columns.map(c => c.el))
  }

  #tile(gif) {
    const box = make('div', 'gif-box')
    const name = nameOf(gif)
    let pick = this.#tiles.get(gif.id)
    if (!pick) {
      pick = Object.assign(make('button', 'gif'), {type: 'button'})
      pick.style.aspectRatio = `${gif.w} / ${gif.h}`
      const image = Object.assign(new Image(), {loading: 'lazy', alt: ''})
      image.src = this.#files.address(gif)
      pick.append(image)
      this.#tiles.set(gif.id, pick)
    }
    pick.title = `Send ${name}`
    pick.setAttribute('aria-label', pick.title)
    pick.onclick = () => {
      $('gifs').hidePopover()
      this.#send(gif)
    }
    box.append(pick)
    if (this.#editing === gif.id) box.append(this.#editor(gif))
    else {
      const edit = Object.assign(make('button', 'icon gif-edit'), {type: 'button', title: 'Omdøb eller slet', innerHTML: icons.edit})
      edit.setAttribute('aria-label', `Omdøb eller slet ${name}`)
      edit.onclick = () => {
        this.#editing = gif.id
        this.#draw()
        $('gif-list').querySelector('form input').select()
      }
      box.append(edit)
    }
    return box
  }

  #editor(gif) {
    const form = make('form', 'gif-form')
    const field = Object.assign(make('input'), {value: nameOf(gif), maxLength: 60, spellcheck: false})
    field.setAttribute('aria-label', 'Navn')
    const stop = () => {
      this.#editing = null
      this.#draw()
      $('gif-search').focus()
    }
    form.onsubmit = async e => {
      e.preventDefault()
      await this.#files.nameGif(gif.id, field.value)
      stop()
    }
    const drop = Object.assign(make('button', 'danger', 'Slet'), {type: 'button', onclick: async () => {
      await this.#files.dropPicture(gif.id)
      stop()
    }})
    form.append(field, Object.assign(make('button', 'primary', 'Gem'), {type: 'submit'}), drop)
    return form
  }
}
