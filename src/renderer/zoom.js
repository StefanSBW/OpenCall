const WIDEST = 2.4 // the shape of a film in 21:9, which is really a little wider than the name says

/**
 * How much a shared screen can be enlarged in a place that is wider than it, as when a film in 21:9 is shown on a screen
 * in 16:9 with black bars above and below. Only the top and bottom are cut off, never the sides, and never more than such
 * a film can do without. Takes {width, height} of both, and returns 1 when there is nothing to gain.
 */
export const zoomFor = (place, picture) => {
  if (!(place.width && place.height && picture.width && picture.height)) return 1
  const shape = picture.width / picture.height
  const zoom = Math.min(place.width / place.height, WIDEST) / shape
  return zoom > 1.02 ? zoom : 1
}
