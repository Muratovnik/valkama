import { describe, expect, test } from 'vitest'

import { withLead } from '@/shared/lib/richLead.ts'
import { inlineWords, parseRichText } from '@/shared/lib/richText.ts'

/** Long enough that a message holding it is not read at a glance. */
const REST = 'The rest of the message says what was measured and under which load. '.repeat(5)

const leadOf = (source: string) => {
  const [first] = withLead(parseRichText(source))
  if (first?.kind !== 'paragraph') return null
  const [opening] = first.children
  return opening?.kind === 'strong' ? inlineWords([opening]) : null
}

describe('the opening of a long message', () => {
  test.each([
    ['a sentence', `The wait was measured again. ${REST}`, 'The wait was measured again.'],
    [
      'a line of its own',
      `Found on a copy of the data:\n\n- ${REST}`,
      'Found on a copy of the data:',
    ],
    [
      'a sentence with a date and a shortened word',
      `Разбор от 12.03.2027, см. раздел 4. ${REST}`,
      'Разбор от 12.03.2027, см. раздел 4.',
    ],
    [
      'a bare date with the sentence after it',
      `21.03. Проверил ветку. ${REST}`,
      '21.03. Проверил ветку.',
    ],
    [
      'a sentence that ends in code',
      `The branch is ready in \`abc1234\`. ${REST}`,
      'The branch is ready in abc1234.',
    ],
    [
      'the words before a colon when the sentence is long',
      `Second measurement: ${'one more figure, '.repeat(12)}and the last. ${REST}`,
      'Second measurement:',
    ],
  ])('is its heading: %s', (_, source, lead) => {
    expect(leadOf(source)).toBe(lead)
  })

  test.each([
    ['a short message', 'The wait was measured again. Twice as long.'],
    ['a message with a heading of its own', `## Measured again\n\nThe wait. ${REST}`],
    ['a long first sentence without a colon', `${'one more figure, '.repeat(20)}and the last.`],
    [
      'a sentence that ends inside a link',
      `Read [the page. And the next](https://example.com) ${REST}`,
    ],
  ])('stays as written: %s', (_, source) => {
    expect(withLead(parseRichText(source))).toEqual(parseRichText(source))
  })

  test('bold words the author opened with are not made bold again', () => {
    const blocks = parseRichText(`**Measured again.** ${REST}`)
    expect(withLead(blocks)).toBe(blocks)
  })

  test('no word is lost or moved', () => {
    const source = `The branch is ready in \`abc1234\`. ${REST}\n\nThe last paragraph.`
    const words = (blocks: ReturnType<typeof parseRichText>) =>
      blocks.map((block) => (block.kind === 'paragraph' ? inlineWords(block.children) : ''))
    expect(words(withLead(parseRichText(source)))).toEqual(words(parseRichText(source)))
  })
})
