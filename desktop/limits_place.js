'use strict'

// Where the two windows of the limits page stand (`limits_windows.js`): the panel beside
// the icon by the clock, and the small window over every other. All in Electron's
// device-independent pixels, so a monitor's scale needs no thought here.

const EDGE_GAP = 8

const right = (rect) => rect.x + rect.width
const bottom = (rect) => rect.y + rect.height
const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(value, max)))

/** A box of `size` as near to `x`, `y` as the work area lets it stand whole. */
function inside(area, size, x, y) {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  return {
    x: clamp(x, area.x, right(area) - width),
    y: clamp(y, area.y, bottom(area) - height),
    width,
    height,
  }
}

/**
 * The side of the display its taskbar takes: the one the work area leaves free that the
 * icon is nearest to. A taskbar that hides itself takes no room, so the nearest side does.
 */
function taskbarSide(icon, { bounds, workArea }) {
  const x = icon.x + icon.width / 2
  const y = icon.y + icon.height / 2
  const sides = [
    { side: 'bottom', taken: bottom(bounds) - bottom(workArea), far: bottom(bounds) - y },
    { side: 'top', taken: workArea.y - bounds.y, far: y - bounds.y },
    { side: 'left', taken: workArea.x - bounds.x, far: x - bounds.x },
    { side: 'right', taken: right(bounds) - right(workArea), far: right(bounds) - x },
  ]
  const taken = sides.filter((one) => one.taken > 0)
  return (taken.length ? taken : sides).sort((a, b) => a.far - b.far)[0].side
}

/**
 * The panel's place: centred on the icon and a gap away from it, toward the screen. An
 * icon among the hidden ones stands above the taskbar, and the panel clears it there too.
 * With no icon to stand by, it takes the corner the clock is in on most screens.
 */
function panelPlace(icon, display, size) {
  const { workArea } = display
  if (!icon?.width || !icon.height) return cornerPlace(display, size)
  const x = icon.x + (icon.width - size.width) / 2
  const y = icon.y + (icon.height - size.height) / 2
  const [left, top] = {
    bottom: [x, icon.y - EDGE_GAP - size.height],
    top: [x, bottom(icon) + EDGE_GAP],
    left: [right(icon) + EDGE_GAP, y],
    right: [icon.x - EDGE_GAP - size.width, y],
  }[taskbarSide(icon, display)]
  return inside(workArea, size, left, top)
}

const cornerPlace = ({ workArea }, size) =>
  inside(
    workArea,
    size,
    right(workArea) - EDGE_GAP - size.width,
    bottom(workArea) - EDGE_GAP - size.height,
  )

const isOffset = (value) => Number.isFinite(value?.x) && Number.isFinite(value?.y)

/**
 * The small window's place. `kept` is what `keptPlace` made of the person's last moves:
 * the monitor it was put on, and its place on each. On a monitor it was never put on it
 * takes the corner; while its own monitor is away it stands on the main one and goes
 * back when that monitor does.
 */
function miniPlace(kept, displays, primary, size) {
  const display = displays.find(({ id }) => String(id) === kept?.display) ?? primary
  const offset = kept?.places?.[String(display.id)]
  if (!isOffset(offset)) return cornerPlace(display, size)
  const { workArea } = display
  return inside(workArea, size, workArea.x + offset.x, workArea.y + offset.y)
}

/** What to remember after the person put the window at `bounds` on `display`. */
function keptPlace(kept, display, bounds) {
  const id = String(display.id)
  const { workArea } = display
  const offset = { x: bounds.x - workArea.x, y: bounds.y - workArea.y }
  return { display: id, places: { ...kept?.places, [id]: offset } }
}

module.exports = { EDGE_GAP, keptPlace, miniPlace, panelPlace }
