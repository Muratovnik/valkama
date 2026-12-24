'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const { HINT_LENGTH, ICON_COLORS, drawIcon, iconHint, iconLook, iconText } = require('./quota_icon')

const glanceOf = (verdict, used, state = 'fresh') => ({
  tightest: { verdict, used_percent: used, state },
})
const hex = (pixels, size, x, y) => {
  const [b, g, r, a] = pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)
  return a ? `#${[r, g, b].map((one) => one.toString(16).padStart(2, '0')).join('')}` : null
}

test('the number is a whole percent, and only a spent window says 100', () => {
  const said = [0, 0.2, 1, 49.5, 99.6, 100, 104].map(iconText)
  assert.deepEqual(said, ['0', '1', '1', '50', '99', '100', '100'])
})

test('the tile says whether the rest lasts, and an old or missing reading loses the hue', () => {
  const tile = (...args) => iconLook(...args).tile
  assert.equal(tile(glanceOf('lasts', 42)), ICON_COLORS.lasts)
  assert.equal(tile(glanceOf('may_run_out', 42)), ICON_COLORS.tight)
  assert.equal(tile(glanceOf('runs_out', 42)), ICON_COLORS.short)
  assert.equal(tile(glanceOf('spent', 100)), ICON_COLORS.short)
  assert.equal(tile(glanceOf('unknown', 42)), ICON_COLORS.plain)
  for (const quiet of [
    iconLook(glanceOf('runs_out', 42, 'silent')),
    iconLook(glanceOf('runs_out', 42), { failed: true }),
  ]) {
    assert.equal(quiet.tile, ICON_COLORS.quiet)
    assert.equal(quiet.text, '42', 'the last number stays')
  }
  assert.deepEqual([iconLook(null).text, iconLook({ tightest: null }).text], ['-', '-'])
})

test('in high contrast each state differs with no colour at all', () => {
  const looks = [
    iconLook(glanceOf('lasts', 42), { contrast: true }),
    iconLook(glanceOf('runs_out', 42), { contrast: true }),
    iconLook(glanceOf('lasts', 42, 'silent'), { contrast: true }),
  ]
  for (const { tile, ink } of looks) {
    assert.deepEqual(new Set([tile, ink]), new Set(['#000000', '#ffffff']))
  }
  const drawn = looks.map((look) => drawIcon(look, 16).toString('hex'))
  assert.equal(new Set(drawn).size, 3)
})

test('every number stands whole inside the tile at each scale Windows draws', () => {
  for (const size of [16, 20, 24, 28, 32, 40, 48]) {
    const seen = new Set()
    for (const text of ['-', ...Array.from({ length: 101 }, (_, share) => String(share))]) {
      const pixels = drawIcon({ text, tile: '#ffffff', ink: '#000000', line: false }, size)
      assert.equal(pixels.length, size * size * 4)
      const ink = []
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          if (hex(pixels, size, x, y) === '#000000') ink.push([x, y])
        }
      }
      assert.ok(ink.length > 0, `${text} at ${size}`)
      for (const at of ink.flat()) assert.ok(at > 0 && at < size - 1, `${text} at ${size}`)
      // Two numbers drawn alike would be one number misread.
      seen.add(ink.join(' '))
    }
    assert.equal(seen.size, 102, `every number has its own shape at ${size}`)
  }
})

const account = (label, ...windows) => ({
  label,
  windows: windows.map(([kind, used, verdict = 'lasts']) => ({ kind, used_percent: used, verdict })),
})

test('the hint has a line for each account, with what the forecast says', () => {
  const glance = {
    ...glanceOf('runs_out', 87),
    accounts: [
      account('Work', ['five_hour', 87.4, 'runs_out'], ['week', 41], ['week_model', 12]),
      account('Home', ['week', 63, 'may_run_out']),
    ],
  }
  assert.equal(
    iconHint(glance, 'en'),
    'Work: 5h 87%, runs out early · week 41%\nHome: week 63%, may run out',
  )
  assert.equal(
    iconHint(glance, 'ru'),
    'Work: 5 ч 87\u00A0%, не хватит · неделя 41\u00A0%\nHome: неделя 63\u00A0%, может не хватить',
  )
  assert.match(iconHint(glance, 'en', { failed: true }), /^Valkama does not answer\nWork:/)
  const old = { ...glance, ...glanceOf('runs_out', 87, 'silent') }
  assert.match(iconHint(old, 'en'), /^Older readings\nWork:/)
  assert.equal(iconHint({ tightest: null, accounts: [] }, 'en'), 'No quota readings')
  assert.equal(iconHint(null, 'en', { failed: true }), 'Valkama does not answer')
  assert.equal(iconHint(null, 'en', { lead: 'First' }), 'First\nNo quota readings')
})

test('what does not fit in the hint is counted, and no line is cut in half', () => {
  const accounts = Array.from({ length: 6 }, (_, index) =>
    account(`Account number ${index}`, ['five_hour', 10 + index], ['week', 20 + index]),
  )
  for (const locale of ['en', 'ru']) {
    const hint = iconHint({ ...glanceOf('lasts', 10), accounts }, locale, { lead: 'First' })
    assert.ok(hint.length <= HINT_LENGTH, `${hint.length}`)
    const [lead, ...lines] = hint.split('\n')
    assert.equal(lead, 'First')
    const [last, ...whole] = lines.toReversed()
    assert.ok(whole.length >= 1)
    for (const line of whole) assert.match(line, /^Account number \d: .*%$/)
    assert.match(last, new RegExp(String(accounts.length - whole.length)))
  }
  const long = [account('A'.repeat(300), ['week', 20, 'may_run_out'])]
  assert.match(iconHint({ ...glanceOf('lasts', 20), accounts: long }, 'ru'), /^A{23}…: неделя/)
})
