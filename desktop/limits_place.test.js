'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const { EDGE_GAP, keptPlace, miniPlace, panelPlace } = require('./limits_place')

const SIZE = { width: 380, height: 400 }
const BAR = 48
const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
const right = ({ x, width }) => x + width
const bottom = ({ y, height }) => y + height

/** A display with its taskbar on one side, and an icon in that bar. */
const BARS = {
  bottom: {
    workArea: { x: 0, y: 0, width: 1920, height: 1080 - BAR },
    icon: { x: 1000, y: 1036, width: 32, height: 40 },
  },
  top: {
    workArea: { x: 0, y: BAR, width: 1920, height: 1080 - BAR },
    icon: { x: 1000, y: 4, width: 32, height: 40 },
  },
  left: {
    workArea: { x: BAR, y: 0, width: 1920 - BAR, height: 1080 },
    icon: { x: 4, y: 600, width: 40, height: 32 },
  },
  right: {
    workArea: { x: 0, y: 0, width: 1920 - BAR, height: 1080 },
    icon: { x: 1876, y: 600, width: 40, height: 32 },
  },
}

const within = (place, area) =>
  place.x >= area.x && place.y >= area.y &&
  right(place) <= right(area) && bottom(place) <= bottom(area)

test('the panel stands off the taskbar on the icon\'s side, whichever side that is', () => {
  const gapOf = {
    bottom: (place, icon) => icon.y - bottom(place),
    top: (place, icon) => place.y - bottom(icon),
    left: (place, icon) => place.x - right(icon),
    right: (place, icon) => icon.x - right(place),
  }
  for (const [side, { workArea, icon }] of Object.entries(BARS)) {
    const place = panelPlace(icon, { bounds, workArea }, SIZE)
    assert.equal(gapOf[side](place, icon), EDGE_GAP, side)
    assert.ok(within(place, workArea), side)
    const along = side === 'bottom' || side === 'top' ? 'x' : 'y'
    const length = along === 'x' ? 'width' : 'height'
    assert.equal(place[along] + place[length] / 2, icon[along] + icon[length] / 2, side)
  }
})

test('an icon at the screen\'s corner, or among the hidden ones, keeps the panel whole', () => {
  const { workArea } = BARS.bottom
  for (const icon of [
    { x: 1880, y: 1036, width: 32, height: 40 },
    { x: 1700, y: 960, width: 32, height: 48 },
  ]) {
    const place = panelPlace(icon, { bounds, workArea }, SIZE)
    assert.ok(within(place, workArea))
    assert.ok(bottom(place) <= icon.y)
  }
})

test('a taskbar that hides itself takes the side the icon is nearest to', () => {
  const place = panelPlace(BARS.top.icon, { bounds, workArea: bounds }, SIZE)
  assert.equal(place.y, bottom(BARS.top.icon) + EDGE_GAP)
})

test('a page taller than the screen is cut to it, and no icon means the clock\'s corner', () => {
  const { workArea } = BARS.bottom
  const tall = panelPlace(BARS.bottom.icon, { bounds, workArea }, { width: 380, height: 5000 })
  assert.deepEqual([tall.y, tall.height], [0, workArea.height])
  for (const none of [undefined, { x: 0, y: 0, width: 0, height: 0 }]) {
    const place = panelPlace(none, { bounds, workArea }, SIZE)
    assert.deepEqual(
      [right(place), bottom(place)],
      [right(workArea) - EDGE_GAP, bottom(workArea) - EDGE_GAP],
    )
  }
})

const MINI = { width: 280, height: 120 }
const main = { id: 1, bounds, workArea: BARS.bottom.workArea }
const beside = {
  id: 2,
  bounds: { x: -2560, y: 0, width: 2560, height: 1440 },
  workArea: { x: -2560, y: 0, width: 2560, height: 1392 },
}

test('the small window comes back to a monitor in sight, and to its own once that returns', () => {
  const onMain = keptPlace(undefined, main, { x: 40, y: 50, ...MINI })
  const kept = keptPlace(onMain, beside, { x: -2000, y: 900, ...MINI })
  const together = miniPlace(kept, [main, beside], main, MINI)
  assert.deepEqual(together, { x: -2000, y: 900, ...MINI })
  const alone = miniPlace(kept, [main], main, MINI)
  assert.deepEqual(alone, { x: 40, y: 50, ...MINI }, 'where it last stood on that monitor')
  assert.deepEqual(miniPlace(kept, [main, beside], main, MINI), together)
})

test('a place outside a monitor that shrank, and a broken one, are brought into sight', () => {
  const kept = keptPlace(undefined, main, { x: 1600, y: 900, ...MINI })
  const small = { ...main, workArea: { x: 0, y: 0, width: 1280, height: 672 } }
  assert.ok(within(miniPlace(kept, [small], small, MINI), small.workArea))
  for (const broken of [undefined, null, 7, { display: '1' }, { places: { 1: { x: 'a', y: 1 } } }]) {
    const place = miniPlace(broken, [main], main, MINI)
    assert.equal(right(place), right(main.workArea) - EDGE_GAP)
  }
})
