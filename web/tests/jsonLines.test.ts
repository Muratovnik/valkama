/** JSON a tool answered in one line is laid out to be read, and anything else is left alone. */
import { expect, it } from 'vitest'

import { jsonLines } from '@/shared/lib/jsonLines.ts'

it('puts a member on each line and keeps every value as it was written', () => {
  expect(
    jsonLines('{"id":12345678901234567890,"rate":1.0,"none":{},"list":[ ],"in":{"a":[1]}}'),
  ).toBe(
    [
      '{',
      '  "id": 12345678901234567890,',
      '  "rate": 1.0,',
      '  "none": {},',
      '  "list": [],',
      '  "in": {',
      '    "a": [',
      '      1',
      '    ]',
      '  }',
      '}',
    ].join('\n'),
  )
})

it('reads marks inside a string as its text, and breaks its lines where it does', () => {
  expect(jsonLines(String.raw`{"text":"a, {b}: \"c\"\nd \\n e"}`)).toBe(
    `{\n  "text": "a, {b}: \\"c\\"\n    d \\\\n e"\n}`,
  )
})

it.each(['', '12', '"words"', '[main 1a2b3c4] add a guide', '{ echo done; }', '{"a": 1} and more'])(
  'leaves %j, which is not JSON, alone',
  (text) => {
    expect(jsonLines(text)).toBeNull()
  },
)

it('lays out what is left of JSON cut short, and no other text cut short', () => {
  expect(jsonLines('{"a":[1,{"b":"wor', true)).toBe('{\n  "a": [\n    1,\n    {\n      "b": "wor')
  expect(jsonLines('[main 1a2b3c4] add a gui', true)).toBeNull()
  expect(jsonLines('{"a":[1,{"b":"wor')).toBeNull()
})
