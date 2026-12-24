import { afterEach, describe, expect, it } from 'vitest'

import { sectionAt } from '@/entities/project-document/planSection.ts'

import { parseRichDocument } from '@/shared/lib/richText.ts'
import {
  findPlace,
  passageTitle,
  placeLink,
  placeOf,
  quoted,
  splitPlace,
  writePlace,
} from '@/shared/lib/textPlace.ts'
import type { TextPlace } from '@/shared/lib/textPlace.ts'
import { documentLink, documentParts, suffixTarget } from '@/shared/lib/textReferences.ts'

const drawn: HTMLElement[] = []
function draw(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  drawn.push(root)
  return root
}
afterEach(() => {
  for (const root of drawn.splice(0)) root.remove()
})

/** A selection from the first letter of `from` to the last of `to`, across elements. */
function select(root: HTMLElement, from: string, to = from): Range {
  const range = document.createRange()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let started = false
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const words = node.textContent ?? ''
    if (!started && words.includes(from)) {
      range.setStart(node, words.indexOf(from))
      started = true
    }
    if (started && words.includes(to)) {
      range.setEnd(node, words.indexOf(to) + to.length)
      return range
    }
  }
  throw new Error(`No ${from}…${to}`)
}
const PLAN =
  '<h2>Сроки</h2><p>Первый этап, 50% работ (без <strong>макета</strong>) — до мая.</p>' +
  '<p>Второй этап начинается после приёмки.</p>'

function placed(root: HTMLElement, from: string, to?: string) {
  const found = placeOf(root, select(root, from, to))
  if (!found) throw new Error('Nothing selected')
  return found
}

/** As the link's address carries it, through the parser every link in a text goes through. */
function travelled(place: TextPlace) {
  const address = `docs/plan.md#kb:a7f3${writePlace(place)}`
  const link = documentLink(address)
  if (!link) throw new Error(`No document in ${address}`)
  return documentParts(link)
}

describe('a passage and its address', () => {
  it('finds again what was selected, through signs an address and Markdown keep for themselves', () => {
    const root = draw(PLAN)
    const { place, text } = placed(root, '50%', 'макета')
    expect(text).toBe('50% работ (без макета')
    const { paths, suffix } = travelled(place)
    expect(paths).toEqual(['docs/plan.md'])
    expect(suffix).not.toMatch(/[\s()<>]/u)
    expect(suffixTarget(suffix)).toEqual({ kind: 'anchor', id: 'kb:a7f3' })
    const back = splitPlace(suffix).place
    expect(back).toEqual(place)
    const found = findPlace(root, place)
    expect(found.status).toBe('found')
    expect(found.range?.toString()).toBe('50% работ (без макета')
  })

  it('names a long passage by its ends and finds all of it', () => {
    const long = Array.from({ length: 60 }, (_, index) => `word${index}`).join(' ')
    const root = draw(`<p>Before. ${long}. After.</p>`)
    const { place } = placed(root, 'word0', 'word59')
    expect(writePlace(place).length).toBeLessThan(300)
    expect(findPlace(root, place).range?.toString()).toBe(long)
  })

  it('tells the same words apart by what stands round them', () => {
    const root = draw('<p>One: ready.</p><p>Two: ready.</p>')
    const range = document.createRange()
    const second = root.querySelectorAll('p')[1].firstChild
    if (!second) throw new Error('No text')
    range.setStart(second, 5)
    range.setEnd(second, 10)
    const selected = placeOf(root, range)
    if (!selected) throw new Error('Nothing selected')
    const found = findPlace(root, selected.place)
    expect(found.range?.startContainer).toBe(second)
  })

  it('says that a passage was edited where its neighbours stand, and that it is gone where they do not', () => {
    const { place } = placed(draw(PLAN), 'до мая')
    const edited = findPlace(draw(PLAN.replace('до мая', 'до конца июня')), place)
    expect(edited.status).toBe('changed')
    expect(edited.range?.toString()).toContain('до конца июня')
    expect(findPlace(draw('<p>Другой документ.</p>'), place)).toEqual({
      status: 'missing',
      range: null,
    })
  })

  it('reads an anchor with no passage as it is and quotes the words over the link', () => {
    expect(splitPlace('#kb:a7f3')).toEqual({ anchor: '#kb:a7f3', place: null })
    expect(splitPlace(':42')).toEqual({ anchor: ':42', place: null })
    expect(splitPlace('#:~:text=ready')).toEqual({
      anchor: '',
      place: { prefix: '', start: 'ready', end: '', suffix: '' },
    })
    expect(quoted('ready', '[plan](docs/plan.md)')).toBe('> ready\n>\n> [plan](docs/plan.md)\n\n')
  })

  it('keeps the paragraphs of a passage apart in the quote, and a table’s cells on one line', () => {
    const root = draw(`${PLAN}<table><tr><td>Срок</td><td>май</td></tr></table>`)
    const { place, text } = placed(root, 'Второй', 'май')
    expect(text).toBe('Второй этап начинается после приёмки.\n\nСрок май')
    expect(findPlace(root, place).status).toBe('found')
    expect(quoted(text, '[plan](docs/plan.md)')).toBe(
      '> Второй этап начинается после приёмки.\n>\n> Срок май\n>\n> [plan](docs/plan.md)\n\n',
    )
    expect(placeLink('plan', 'One\n\ntwo', 'docs/plan.md')).toBe('[plan · «One two»](docs/plan.md)')
  })

  it.each([
    [
      'a short paragraph, without its full stop',
      'Export the claims.\n\nThen the rest.',
      'Export the claims',
    ],
    ['the question it asks', 'Who takes this?', 'Who takes this?'],
    [
      'the first sentence of a long paragraph',
      `The export leaves out step claims. ${'More words. '.repeat(20)}`,
      'The export leaves out step claims',
    ],
    [
      'the whole words a title holds of a long sentence',
      `${'exports '.repeat(30)}end`,
      `${'exports '.repeat(12).trimEnd()}…`,
    ],
    ['a word longer than a title', 'x'.repeat(150), `${'x'.repeat(100)}…`],
  ])('titles a task by %s', (_name, text, title) => {
    expect(passageTitle(text)).toBe(title)
  })
})

describe('the section of a plan a passage stands in', () => {
  const shown = parseRichDocument(
    [
      '# Plan',
      '',
      '<!-- kb:whole -->',
      '## Work',
      '',
      'Intro.',
      '',
      '<!-- kb:first -->',
      '### First',
      '',
      'Of the first.',
      '',
      '### Second',
      '',
      'Of the second.',
      '',
      '## Later',
      '',
      'Of later.',
    ].join('\n'),
    { base: 'docs/plan.md' },
  )
  const at = (words: string) => {
    const index = shown.blocks.findIndex(({ block }) => JSON.stringify(block).includes(words))
    expect(index).toBeGreaterThan(-1)
    return sectionAt(shown, index)
  }

  it('takes the plan anchors of the sections round it, the nearest first, and no neighbour’s', () => {
    expect(at('Of the first.')).toEqual({
      anchor: 'kb:first',
      heading: 'First',
      plan: ['kb:first', 'kb:whole'],
    })
    expect(at('Of the second.')).toEqual({
      anchor: 'kb:whole',
      heading: 'Second',
      plan: ['kb:whole'],
    })
    expect(at('Of later.')).toEqual({ anchor: 'later', heading: 'Later', plan: [] })
  })
})
