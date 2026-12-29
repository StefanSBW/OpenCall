import {PICTURE_MAX} from './config.js'
import {icons} from './icons.js'
import {isMoving, recordMotion} from './motion.js'
import {PICTURE_LENGTH} from './people.js'
import {$, notify} from './ui.js'

const SIDE = 192
const CLOSEST = 5

const pickFile = () =>
  new Promise(resolve => {
    const input = $('picture-file')
    input.value = ''
    input.oncancel = () => resolve(null)
    input.onchange = () => resolve(input.files[0] ?? null)
    input.click()
  })

/** A square JPEG of at most `most` characters, so it is small enough to go with a message through the relays. */
const toPicture = (canvas, most) => {
  for (let quality = 0.88; ; quality -= 0.08) {
    const picture = canvas.toDataURL('image/jpeg', quality)
    if (picture.length < most || quality < 0.1) return picture
  }
}

/** Lets the user move, zoom and turn an image inside the circle. Resolves to draw(g, image, side), or null. */
const place = (image, {hint, square}, work) =>
  new Promise(resolve => {
    const {naturalWidth: w, naturalHeight: h} = image
    const stage = $('crop-stage')
    const zoom = $('crop-zoom')
    let [x, y, turns] = [0, 0, 0] // x and y are how far the middle has been moved, as a part of the stage
    const least = Math.min(w, h) / Math.max(w, h) // the whole image is visible
    zoom.min = String(Math.log(least))
    zoom.max = String(Math.log(CLOSEST))
    zoom.value = '0'
    /** How many stages wide one pixel of the image is. */
    const scale = () => Math.exp(Number(zoom.value)) / Math.min(w, h)
    const draw = () => {
      const [wide, high] = turns % 2 ? [h, w] : [w, h]
      const room = length => Math.max(0, (length * scale() - 1) / 2)
      x = Math.min(room(wide), Math.max(-room(wide), x))
      y = Math.min(room(high), Math.max(-room(high), y))
      const side = stage.clientWidth
      image.style.transform = `translate(-50%, -50%) translate(${x * side}px, ${y * side}px) rotate(${turns * 90}deg) scale(${scale() * side})`
    }
    let last = scale()
    /** After a change of size. What is in the middle stays there. */
    const zoomed = () => {
      const now = scale()
      x *= now / last
      y *= now / last
      last = now
      draw()
    }
    zoom.oninput = zoomed
    const zoomBy = change => {
      zoom.value = String(Number(zoom.value) + change)
      zoomed()
    }
    stage.onwheel = e => {
      e.preventDefault()
      zoomBy(-e.deltaY / 600)
    }
    let from = [0, 0]
    stage.onpointerdown = e => {
      if (e.button) return
      stage.setPointerCapture(e.pointerId)
      stage.classList.add('held')
      from = [e.clientX, e.clientY]
    }
    stage.onpointermove = e => {
      if (!stage.hasPointerCapture(e.pointerId)) return
      x += (e.clientX - from[0]) / stage.clientWidth
      y += (e.clientY - from[1]) / stage.clientWidth
      from = [e.clientX, e.clientY]
      draw()
    }
    stage.onlostpointercapture = () => stage.classList.remove('held')
    stage.onkeydown = e => {
      const [dx, dy, dz] = {ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, -1, 0], ArrowDown: [0, 1, 0], '+': [0, 0, 1], '-': [0, 0, -1]}[e.key] ?? []
      if (dx === undefined) return
      e.preventDefault()
      x += dx * 0.02
      y += dy * 0.02
      zoomBy(dz * 0.05)
    }
    $('crop-turn').onclick = () => {
      turns = (turns + 1) % 4
      ;[x, y] = [-y, x]
      draw()
    }
    $('crop-reset').onclick = () => {
      ;[x, y, turns] = [0, 0, 0]
      zoom.value = '0'
      last = scale()
      draw()
    }
    let closed = false
    stage.classList.toggle('square', square)
    $('crop-hint').textContent = hint
    $('crop-hint').hidden = !hint
    const use = $('crop-use')
    use.disabled = false
    use.textContent = 'Brug billedet'
    let result = null
    use.onclick = async () => {
      use.disabled = true
      try {
        result = await work((g, source, side) => {
          g.save()
          g.imageSmoothingQuality = 'high'
          g.fillStyle = '#fff'
          g.fillRect(0, 0, side, side)
          g.translate(side / 2 + x * side, side / 2 + y * side)
          g.rotate((turns * Math.PI) / 2)
          g.scale(scale() * side, scale() * side)
          g.drawImage(source, -w / 2, -h / 2, w, h)
          g.restore()
        }, part => !closed && (use.textContent = `Gør klar… ${Math.round(part * 100)} %`))
      } catch (err) {
        console.warn('picture', err)
        notify('Billedet kunne ikke bruges. Prøv en anden fil.')
      }
      if (!closed) $('cropper').close()
    }
    $('cropper').onclose = () => {
      if (closed) return
      closed = true
      image.remove()
      resolve(result)
    }
    stage.prepend(image)
    $('cropper').showModal()
    draw()
    stage.focus()
  })

/**
 * Lets the user pick an image and place it. Returns {picture, film}, where the picture is a small square JPEG and
 * the film is the same in motion, if there is any. Returns null if the user changes their mind. `hint` is shown with a
 * picture that moves, and `square` is for one that isn't shown in a circle.
 */
export const choosePicture = async ({most = PICTURE_LENGTH, hint = '', square = false} = {}) => {
  const file = await pickFile()
  if (!file) return null
  if (file.size > PICTURE_MAX) return void notify('Billedet må højst fylde 25 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = Object.assign(new Image(), {src: url, alt: '', draggable: false})
    await image.decode()
    if (!image.naturalWidth) throw new Error('no size')
    const moving = await isMoving(file)
    return await place(image, {hint: moving ? hint : '', square}, async (draw, progress) => {
      const canvas = Object.assign(document.createElement('canvas'), {width: SIDE, height: SIDE})
      let still = false
      const film = moving && (await recordMotion(file, SIDE, (g, frame) => {
        draw(g, frame, SIDE)
        // The picture is the same as the first one in the film.
        if (!still) canvas.getContext('2d').drawImage(g.canvas, 0, 0)
        still = true
      }, progress))
      if (!moving) draw(canvas.getContext('2d'), image, SIDE)
      return {picture: toPicture(canvas, most), film: film || null}
    })
  } catch (err) {
    console.warn('picture', err)
    notify('Billedet kunne ikke åbnes. Prøv en anden fil.')
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

$('crop-turn').innerHTML = icons.turn
