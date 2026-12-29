import {isSharing, callEvents, inThisCall} from './call.js'
import {MAX_MEMBERS, isGroup, membersOf} from './groups.js'
import {icons} from './icons.js'
import {nameOf} from './talk.js'
import {$, drawName, make, prefs, savePrefs, setAvatar} from './ui.js'

const ROOM = 700 // how wide the chat has to be for the members to fit beside it, the same as in style.css

/** The members of the open group, beside its chat. */
export class Crew {
  #people
  #calls
  #actions
  #shown = ''

  /** actions: {open(member), add(group), all(group), group() → the open chat, connected() → are we online} */
  constructor({people, calls, actions}) {
    this.#people = people
    this.#calls = calls
    this.#actions = actions
    for (const source of [people, calls]) source.addEventListener('change', () => this.draw())
    callEvents.addEventListener('drawn', () => this.draw())
    callEvents.addEventListener('end', () => this.draw())
    // Opening another chat changes its name at the top.
    new MutationObserver(() => this.draw()).observe($('talk-name'), {childList: true})
    $('toggle-crew').onclick = () => {
      if ($('talk').clientWidth < ROOM) return actions.all(actions.group())
      savePrefs({crew: !prefs.crew})
      this.draw()
    }
    this.draw()
  }

  /** `again` draws it even if the members are the same, when they are to be shown in another way. */
  draw({again = false} = {}) {
    const group = this.#actions.group()
    const shown = isGroup(group) && this.#people.inGroup(group) && prefs.crew
    $('crew').hidden = !shown
    $('toggle-crew').setAttribute('aria-pressed', String(Boolean(shown)))
    if (!shown) return void (this.#shown = '')
    const people = this.#people
    const mine = this.#calls.isMine(group)
    const inside = this.#calls.inside(group)
    const all = membersOf(people.groups.get(group)).map(key => {
      const person = {...people.person(key), key}
      const self = key === people.me
      const online = self ? this.#actions.connected() : people.online(key)
      const calling = self ? mine : inside.includes(key) || (mine && inThisCall(key))
      const doing = calling ? (mine && isSharing(key) ? 'Deler skærm' : 'I opkald') : !self && people.busy(key) ? 'Vil ikke forstyrres' : ''
      return {person: {...person, name: nameOf(person)}, online, calling, busy: !self && people.busy(key), doing}
    })
    all.sort((a, b) => b.calling - a.calling || b.online - a.online || a.person.name.localeCompare(b.person.name, 'da'))
    const now = JSON.stringify([group, all])
    // Drawing it again would start pictures that move over, and take the focus away.
    if (now === this.#shown && !again) return
    this.#shown = now
    const add = Object.assign(make('button', 'wide'), {type: 'button', innerHTML: icons.addPerson, disabled: all.length >= MAX_MEMBERS, onclick: () => this.#actions.add(group)})
    add.append('Tilføj medlemmer')
    $('crew').replaceChildren(make('h2', '', `Medlemmer: ${all.length}`), ...all.map(m => this.#row(m)), add)
  }

  #row({person, online, busy, calling, doing}) {
    const row = Object.assign(make('button', 'contact'), {type: 'button', onclick: () => this.#actions.open(person.key)})
    const avatar = make('span', 'avatar')
    setAvatar(avatar, person, {moves: online, away: !online})
    const lines = make('span', 'lines')
    const name = make('b')
    drawName(name, person)
    lines.append(name)
    if (doing) lines.append(make('small', calling ? 'on' : '', doing))
    if (online) {
      const wrap = make('span', `online ${busy ? 'busy' : ''}`)
      wrap.append(avatar)
      row.append(wrap, lines)
    } else row.append(avatar, lines)
    row.setAttribute('aria-label', [person.name, doing || (online ? 'online' : 'offline')].join(', '))
    return row
  }
}
