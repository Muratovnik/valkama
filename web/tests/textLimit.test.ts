import { expect, test } from 'vitest'

import { codePoints, overLimit } from '@/shared/lib/textLimit.ts'

test('a text is measured in code points, as the server measures it', () => {
  // A joined emoji is several characters to the server, though one to a reader.
  expect(['', 'Ж', '🍵', '👩‍💻', 'e\u{301}'].map((text) => codePoints(text))).toEqual([0, 1, 1, 3, 2])
})

test.each([
  ['plain letters', 'Ж'.repeat(10)],
  ['one pair among letters', `🍵${'x'.repeat(8)}Я`],
  ['nothing but pairs', '🍵'.repeat(10)],
])('ten characters fit a limit of ten and eleven do not: %s', (_, text) => {
  expect(overLimit(text, 10)).toBe(false)
  expect(overLimit(`${text}x`, 10)).toBe(true)
  expect(overLimit(`${text}🍵`, 10)).toBe(true)
})
