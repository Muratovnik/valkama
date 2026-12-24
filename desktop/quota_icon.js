'use strict'

// What the icon by the clock shows: the share spent of the tightest quota window, on a
// tile whose colour says whether what is left lasts to the reset. The figures and the
// verdict are the server's (`GET /api/analytics/quota/glance`); this file draws them and
// words the hint.
//
// The number is drawn pixel by pixel for each size Windows asks for, 16 pixels at 100 %
// and 24 at 150 %. A digit has seven straight strokes, so its edges fall on whole pixels
// and stay sharp at sizes where a scaled font turns grey.

const ICON_COLORS = {
  lasts: '#7bd6a1',
  tight: '#d9b06a',
  short: '#f99a8f',
  plain: '#ececec',
  ink: '#0d0d0d',
  quiet: '#262728',
  quietInk: '#c4c4c4',
}
/** Written into `ICON_COLORS` by web/scripts/sync-tokens.mjs from tokens.css. */
const ICON_TOKENS = {
  lasts: '--color-success',
  tight: '--color-warning',
  short: '--color-danger',
  plain: '--color-text',
  ink: '--color-text-on-action',
  quiet: '--color-navigation-active',
  quietInk: '--color-text-muted',
}

/** The tile of each verdict; one with no forecast claims nothing about the reset. */
const TILES = {
  lasts: 'lasts',
  may_run_out: 'tight',
  runs_out: 'short',
  spent: 'short',
  unknown: 'plain',
}
/** The verdicts a reader who sees no colour is told apart by an inverted tile. */
const ALARMS = new Set(['runs_out', 'spent'])

// The strokes of a digit: top, upper right, lower right, bottom, lower left, upper left,
// middle.
const DIGITS = {
  0: [1, 1, 1, 1, 1, 1, 0],
  1: [0, 1, 1, 0, 0, 0, 0],
  2: [1, 1, 0, 1, 1, 0, 1],
  3: [1, 1, 1, 1, 0, 0, 1],
  4: [0, 1, 1, 0, 0, 1, 1],
  5: [1, 0, 1, 1, 0, 1, 1],
  6: [1, 0, 1, 1, 1, 1, 1],
  7: [1, 1, 1, 0, 0, 0, 0],
  8: [1, 1, 1, 1, 1, 1, 1],
  9: [1, 1, 1, 1, 0, 1, 1],
  '-': [0, 0, 0, 0, 0, 0, 1],
}

/** The figure as the icon writes it: a whole percent that never rounds up to spent. */
function iconText(used) {
  if (used >= 100) return '100'
  return String(used > 0 ? Math.max(1, Math.min(99, Math.round(used))) : 0)
}

/**
 * How the icon looks: its text, the colours of the tile and the ink, and whether a line
 * stands under the number, which says "an older reading" where no colour may say it.
 */
function iconLook(glance, { failed = false, contrast = false } = {}) {
  const found = glance?.tightest
  const text = found ? iconText(found.used_percent) : '-'
  // An older reading is still the last one there is: it keeps its number and loses its hue.
  const quiet = failed || !found || found.state !== 'fresh'
  if (contrast) {
    const alarm = !quiet && ALARMS.has(found.verdict)
    return {
      text,
      tile: alarm ? '#ffffff' : '#000000',
      ink: alarm ? '#000000' : '#ffffff',
      line: quiet,
    }
  }
  if (quiet) return { text, tile: ICON_COLORS.quiet, ink: ICON_COLORS.quietInk, line: false }
  const tile = ICON_COLORS[TILES[found.verdict] ?? 'plain']
  return { text, tile, ink: ICON_COLORS.ink, line: false }
}

/** The rectangles of a text centred on a square of `size` pixels, as `[x, y, w, h]`. */
function strokes(text, size) {
  const line = Math.max(2, Math.floor(size / 8))
  const margin = Math.max(1, Math.round(size / 16))
  const gap = text.length > 2 ? Math.max(1, Math.floor(line / 2)) : line
  const wide = [...text].filter((digit) => digit !== '1').length
  const narrow = text.length - wide
  const room = size - 2 * margin - gap * (text.length - 1) - line * narrow
  // One digit alone keeps the width it has beside another, or it would fill the tile.
  const pair = Math.floor((size - 2 * margin - gap) / 2)
  const width = wide ? Math.min(pair, Math.floor(room / wide)) : 0
  const height = Math.round(size * 0.62)
  const total = width * wide + line * narrow + gap * (text.length - 1)
  const top = Math.floor((size - height) / 2)
  const middle = Math.floor((height - line) / 2)
  let left = Math.floor((size - total) / 2)
  const found = []
  for (const digit of text) {
    const w = digit === '1' ? line : width
    const right = left + w - line
    const at = [
      [left, top, w, line],
      [right, top, line, middle + line],
      [right, top + middle, line, height - middle],
      [left, top + height - line, w, line],
      [left, top + middle, line, height - middle],
      [left, top, line, middle + line],
      [left, top + middle, w, line],
    ]
    found.push(...at.filter((_, index) => DIGITS[digit][index]))
    left += w + gap
  }
  return found
}

const channels = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))

/** The icon as the BGRA pixels `nativeImage.createFromBitmap` takes. */
function drawIcon({ text, tile, ink, line }, size) {
  const pixels = Buffer.alloc(size * size * 4)
  const cut = Math.max(1, Math.round(size / 8))
  const put = (x, y, hex) => {
    const [r, g, b] = channels(hex)
    pixels.set([b, g, r, 255], (y * size + x) * 4)
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Corners cut on the diagonal: a curve at this size would need half-lit pixels.
      const corner = Math.min(x, size - 1 - x) + Math.min(y, size - 1 - y)
      if (corner >= cut) put(x, y, tile)
    }
  }
  const thin = Math.max(1, Math.round(size / 16))
  const quarter = Math.round(size / 4)
  const under = [quarter, size - 2 * thin, size - 2 * quarter, thin]
  for (const [left, top, width, height] of [...strokes(text, size), ...(line ? [under] : [])]) {
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < left + width; x += 1) put(x, y, ink)
    }
  }
  return pixels
}

/** Windows cuts a tray icon's hint after this many characters. */
const HINT_LENGTH = 127

const WORDS = {
  en: {
    five_hour: '5h',
    week: 'week',
    runs_out: ', runs out early',
    may_run_out: ', may run out',
    spent: ', spent',
    older: 'Older readings',
    none: 'No quota readings',
    failed: 'Valkama does not answer',
    more: (count) => `${count} more`,
    percent: (share) => `${share}%`,
  },
  ru: {
    five_hour: '5 ч',
    week: 'неделя',
    runs_out: ', не хватит',
    may_run_out: ', может не хватить',
    spent: ', исчерпано',
    older: 'Показания давние',
    none: 'Нет показаний квоты',
    failed: 'Valkama не отвечает',
    more: (count) => `Ещё ${count}`,
    percent: (share) => `${share}\u00A0%`,
  },
}

const cutTo = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text)

/** One account in a line: its name, then each window's share and what the forecast says. */
function accountLine({ label, windows }, words) {
  const shares = windows
    // A model's week stands under the account's own; the panel has the room to name it.
    .filter(({ kind }) => kind !== 'week_model')
    .map(({ kind, used_percent: used, verdict }) =>
      `${words[kind]} ${words.percent(iconText(used))}${words[verdict] ?? ''}`)
  return `${cutTo(label, 24)}: ${shares.join(' · ')}`
}

/**
 * The icon's hint: a line for each account from the tightest on, as many whole lines as
 * fit, then how many are left for the panel; before them, why the figures may be old, and
 * first of all `lead`, a line of the host's own.
 */
function iconHint(glance, locale, { failed = false, lead = '' } = {}) {
  const words = WORDS[locale]
  const accounts = (glance?.accounts ?? []).filter(({ windows }) =>
    windows.some(({ kind }) => kind !== 'week_model'),
  )
  const lines = lead ? [lead] : []
  if (failed) lines.push(words.failed)
  else if (!accounts.length) lines.push(words.none)
  else if (glance.tightest.state !== 'fresh') lines.push(words.older)
  for (const [index, account] of accounts.entries()) {
    const left = accounts.length - index - 1
    const tail = left ? [words.more(left)] : []
    const line = accountLine(account, words)
    if ([...lines, line, ...tail].join('\n').length > HINT_LENGTH) {
      lines.push(words.more(left + 1))
      break
    }
    lines.push(line)
  }
  return cutTo(lines.join('\n'), HINT_LENGTH)
}

module.exports = { HINT_LENGTH, ICON_COLORS, ICON_TOKENS, drawIcon, iconHint, iconLook, iconText }
