/**
 * The find of a conversation over a double of the server: Ctrl+F opens its bar in place of the
 * browser's; a word is asked for once, after the typing stops; the newest match comes first and
 * Enter goes up from it; a match the page does not hold opens the conversation at it; a message
 * shown by its first lines opens; a failed read is said and asked again; and of two conversations
 * the keys are the one's that holds the focus.
 *
 * What stands where on the screen is checked in a browser (`production-conversation-find`).
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { bar, count, current, field, findKeys, press, stubHighlights } from '../support/listFind.ts'
import { mountConversation, page, serveTranscript } from '../support/transcriptConversation.ts'

const said = (line: number, text: string, more: object = {}) => ({
  id: `${line}.0`,
  kind: 'assistant',
  text,
  ...more,
})
const LOADED = [
  said(50, 'The export key is read here.'),
  said(60, 'Nothing about it.'),
  said(70, 'Two words: export, then export again.'),
]
/** Longer than the pause after the last letter. */
const TYPED = 300
/** Longer than «Searching…» stays once it was said. */
const SAID = 250
/** Said before the loaded page. */
const EARLIER = said(10, 'We began with the export of the names.')
const match = (line: number) => ({ id: `${line}.0`, from: `at:${line}` })
const FOUND = [match(10), match(50), match(70)]

/** The words asked for, in their order, and the cursors the journal was opened at. */
let asked: string[] = []
let read: string[] = []
let answers: (words: string) => Response | Promise<Response>
const mounted: VueWrapper[] = []

beforeEach(() => {
  stubHighlights()
  Element.prototype.checkVisibility = () => true
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  asked = []
  read = []
  answers = () => Response.json({ state: 'ready', total: FOUND.length, matches: FOUND })
  serveTranscript((url) => {
    const query = new URL(url, 'http://localhost').searchParams
    const words = query.get('find')
    if (words !== null) {
      asked.push(words)
      return answers(words)
    }
    const from = query.get('after')
    if (from !== null) read.push(from)
    return Response.json(
      from === 'at:10' ? page([EARLIER], null, 'on', false) : page(LOADED, 'older', '', false),
    )
  })
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(Element.prototype, 'checkVisibility')
})

async function conversation() {
  const wrapper = mountConversation({ attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

/** Types into the open bar and lets the pause after the last letter pass. */
async function look(term: string) {
  const input = field()
  if (!input) throw new Error('no find bar to type in')
  input.value = term
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await vi.advanceTimersByTimeAsync(TYPED)
  await flushPromises()
  await vi.advanceTimersByTimeAsync(SAID)
  await new Promise((resolve) => requestAnimationFrame(resolve))
}
const texts = (wrapper: VueWrapper) =>
  wrapper.findAll('[data-transcript-entry]').map((row) => row.attributes('data-transcript-entry'))

it('opens its own bar on Ctrl+F, asks once the typing stops, and walks up from the newest match', async () => {
  const wrapper = await conversation()
  const feed = wrapper.get<HTMLElement>('[data-conversation-feed]').element
  feed.focus()
  expect(findKeys().defaultPrevented).toBe(true)
  await flushPromises()
  expect(bar()?.getAttribute('aria-label')).toBe('Find in the conversation')
  expect(document.activeElement).toBe(field())

  const input = field() as HTMLInputElement
  for (const term of ['e', 'ex', 'exp']) {
    input.value = term
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(asked).toEqual([])
  await look('export')
  expect(asked).toEqual(['export'])
  expect(count()).toBe('3 of 3')

  await press({ key: 'Enter' })
  expect(count()).toBe('2 of 3')
  await press({ key: 'Enter', shiftKey: true })
  expect(count()).toBe('3 of 3')
  // A step walks the answer it has.
  expect(asked).toEqual(['export'])

  await press({ key: 'Escape' })
  expect(bar()).toBeNull()
  expect(document.activeElement).toBe(feed)
})

it('opens the conversation at a match the page does not hold', async () => {
  const wrapper = await conversation()
  findKeys()
  await flushPromises()
  await look('export')
  expect(texts(wrapper)).toEqual(['50.0', '60.0', '70.0'])
  await press({ key: 'Enter' })
  expect(read).toEqual([])
  await press({ key: 'Enter' })
  await flushPromises()
  expect(count()).toBe('1 of 3')
  expect(read).toEqual(['at:10'])
  expect(texts(wrapper)).toEqual(['10.0'])
})

it('says that nothing matches, and that a read failed, which Enter asks again', async () => {
  await conversation()
  findKeys()
  await flushPromises()
  answers = () => Response.json({ state: 'ready', total: 0, matches: [] })
  await look('absent')
  expect(count()).toBe('Not in the messages')

  answers = () => new Response('{}', { status: 503 })
  await look('export')
  expect(count()).toBe('Search failed')
  answers = () => Response.json({ state: 'ready', total: FOUND.length, matches: FOUND })
  await press({ key: 'Enter' })
  await flushPromises()
  expect(asked).toEqual(['absent', 'export', 'export'])
  expect(count()).toBe('3 of 3')
})

it('drops the answer to a word that has been typed over', async () => {
  await conversation()
  findKeys()
  await flushPromises()
  let release = (_answer: Response) => {}
  answers = (words) =>
    words === 'exp'
      ? new Promise((resolve) => {
          release = resolve
        })
      : Response.json({ state: 'ready', total: 1, matches: [match(50)] })
  await look('exp')
  await look('export key')
  expect(count()).toBe('1 of 1')
  release(Response.json({ state: 'ready', total: FOUND.length, matches: FOUND }))
  await flushPromises()
  expect(count()).toBe('1 of 1')
})

it('asks at once on Enter, and not again when the pause ends', async () => {
  await conversation()
  findKeys()
  await flushPromises()
  const input = field() as HTMLInputElement
  input.value = 'export'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await press({ key: 'Enter' })
  expect(asked).toEqual(['export'])
  expect(count()).toBe('3 of 3')
  await vi.advanceTimersByTimeAsync(TYPED)
  expect(asked).toEqual(['export'])
})

it('gives the keys to the conversation that holds the focus', async () => {
  const first = await conversation()
  const second = await conversation()
  second.get<HTMLElement>('[data-conversation-feed]').element.focus()
  findKeys()
  await flushPromises()
  expect(first.find('[role="search"]').exists()).toBe(false)
  expect(second.find('[role="search"]').exists()).toBe(true)
})

it('marks the words of the message it stands on apart from the rest', async () => {
  await conversation()
  findKeys()
  await flushPromises()
  await look('EXPORT')
  expect(current().map(({ text }) => text)).toEqual(['export', 'export'])
})
