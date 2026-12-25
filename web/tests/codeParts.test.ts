/** Code is coloured part by part, and the parts are the text: no letter is lost or changed. */
import { describe, expect, it } from 'vitest'

import { codeParts } from '@/shared/lib/codeParts.ts'

const parts = (text: string, language: string) =>
  codeParts(text, language).flatMap(({ kind, text: word }) => (kind ? [[kind, word]] : []))

describe('codeParts', () => {
  it.each([
    [
      'json',
      '{"size": -12.5, "tags": ["a: b", null]}',
      [
        ['name', '"size"'],
        ['value', '-12.5'],
        ['name', '"tags"'],
        ['string', '"a: b"'],
        ['value', 'null'],
      ],
    ],
    [
      'diff',
      '@@ -1 +1 @@\n-old - line\n+new\n same',
      [
        ['comment', '@@ -1 +1 @@'],
        ['removed', '-old - line'],
        ['added', '+new'],
      ],
    ],
    [
      'sh',
      `grep --count 'a # b' notes.txt | sort -r # by size`,
      [
        ['option', '--count'],
        ['string', `'a # b'`],
        ['operator', '|'],
        ['option', '-r'],
        ['comment', '# by size'],
      ],
    ],
    [
      'ts',
      'const size = 3 // rows\nreturn `${size}`',
      [
        ['keyword', 'const'],
        ['value', '3'],
        ['comment', '// rows'],
        ['keyword', 'return'],
        ['string', '`${size}`'],
      ],
    ],
    [
      'python',
      'def total(rows):  # all\n    return "sum"',
      [
        ['keyword', 'def'],
        ['comment', '# all'],
        ['keyword', 'return'],
        ['string', '"sum"'],
      ],
    ],
    [
      'yaml',
      'title: guide\nshown: true',
      [
        ['name', 'title'],
        ['name', 'shown'],
        ['value', 'true'],
      ],
    ],
    [
      'html',
      '<a href="/guide">Guide</a>',
      [
        ['name', '<a'],
        ['string', '"/guide"'],
        ['name', '>'],
        ['name', '</a'],
        ['name', '>'],
      ],
    ],
  ])('marks what a reader of %s looks for', (language, text, marked) => {
    expect(parts(text, language)).toEqual(marked)
  })

  it('does not take a part of a word for a word, an option or a number', () => {
    expect(parts('format2 is notconst and e-mail', 'ts')).toEqual([])
    expect(parts('web-app file-2 a#b', 'sh')).toEqual([])
  })

  it.each(['json', 'diff', 'sh', 'powershell', 'ts', 'python', 'yaml', 'html', 'unheard-of', ''])(
    'keeps every letter of a text cut anywhere, read as %s',
    (language) => {
      const text = `{"a": "b\\"c", 'd': \`e\` <f g="h"> # i\n+ j -k --l /* m \\`
      for (let end = 0; end <= text.length; end++) {
        const cut = text.slice(0, end)
        expect(
          codeParts(cut, language)
            .map((part) => part.text)
            .join(''),
        ).toBe(cut)
      }
    },
  )

  it('draws a long text as a bounded number of parts, and all of it', () => {
    const text = '"a": 1, '.repeat(5000)
    const drawn = codeParts(text, 'json')
    expect(drawn.length).toBeLessThan(2100)
    expect(drawn.map((part) => part.text).join('')).toBe(text)
  })
})
