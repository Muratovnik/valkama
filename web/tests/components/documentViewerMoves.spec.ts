/**
 * Moving inside the viewer: Back through several documents, a link within one, and what
 * a press in the text says and does.
 */
import { nextTick, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { i18n } from '@/shared/i18n/index.ts'

import {
  blocks,
  body,
  control,
  copied,
  disk,
  file,
  known,
  opened,
  read,
  resolve,
  status,
  surface,
  viewer,
  viewerSuite,
} from '../support/documentViewer.ts'
import { hintOf } from '../support/hint.ts'

vi.mock('@/shared/api/documentApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/documentApi.ts')>()),
  readDocument: vi.fn(),
  resolveDocuments: vi.fn(),
}))

viewerSuite()

const PLAN = '# The plan\n\nSome words.\n'

const step = (name: string, to: string) => `# ${name}\n\nOn to [the next](${to}).\n`

async function press(name: string) {
  const button = [
    ...(surface()?.querySelectorAll<HTMLElement>('.document-text .rich-reference') ?? []),
  ].find((candidate) => candidate.textContent?.trim() === name)
  if (!button) throw new Error(`No link ${name}`)
  button.click()
  await flushPromises()
  await nextTick()
}

const link = () => surface()?.querySelector<HTMLElement>('.document-text .rich-reference')
const heading = () => surface()?.querySelector('.document-text h2')?.textContent?.trim()

describe('moving between documents', () => {
  it('Back goes through three documents and returns each to its place', async () => {
    disk['docs/one.md'] = file('docs/one.md', step('One', 'sub/two.md'))
    disk['docs/sub/two.md'] = file('docs/sub/two.md', step('Two', '../three.md'))
    disk['docs/three.md'] = file('docs/three.md', '# Three\n')
    known['docs/sub/two.md'] = {
      status: 'file',
      project: 'demo',
      relative: 'docs/sub/two.md',
      markdown: true,
    }
    known['docs/three.md'] = {
      status: 'file',
      project: 'demo',
      relative: 'docs/three.md',
      markdown: true,
    }
    await opened('docs/one.md')
    await flushPromises()
    expect(control('Back to docs/one.md')).toBeUndefined()
    const leave = async (place: number, link: string) => {
      const scroller = body()
      if (!scroller) throw new Error('No body')
      scroller.scrollTop = place
      await press(link)
      await flushPromises()
    }
    await leave(310, 'the next')
    expect(heading()).toBe('Two')
    await leave(120, 'the next')
    expect(heading()).toBe('Three')
    expect(resolve).toHaveBeenCalledWith({ project: 'demo', exact: true }, ['docs/sub/two.md'])

    const backTo = vi.spyOn(HTMLElement.prototype, 'scrollTo')
    control('Back to docs/sub/two.md')?.click()
    await flushPromises()
    await nextTick()
    expect(heading()).toBe('Two')
    expect(backTo).toHaveBeenLastCalledWith({ top: 120 })
    control('Back to docs/one.md')?.click()
    await flushPromises()
    await nextTick()
    expect(heading()).toBe('One')
    expect(backTo).toHaveBeenLastCalledWith({ top: 310 })
    expect(control('Back to docs/one.md')).toBeUndefined()
  })

  it('Back follows the original destination past inserted links with the same caption', async () => {
    const path = 'docs/one.md'
    disk[path] = file(path, step('One', 'two.md'))
    for (const name of ['two', 'other']) {
      const relative = `docs/${name}.md`
      disk[relative] = file(relative, `# ${name}`)
      known[relative] = { status: 'file', project: 'demo', relative, markdown: true }
    }
    await opened(path)
    await flushPromises()
    link()?.focus()
    await press('the next')
    expect(heading()).toBe('two')
    disk[path] = file(
      path,
      '# One\n\nAdded\n\n[the next](other.md) and [the next](two.md)',
      'b'.repeat(16),
    )
    control('Back to docs/one.md')?.click()
    await flushPromises()
    const active = document.activeElement
    expect(active).toBe(surface()?.querySelectorAll('.document-text .rich-reference')[1])
    if (active instanceof HTMLElement) active.click()
    await flushPromises()
    expect(heading()).toBe('two')
  })

  it('a link to a place in the same document moves there, reads nothing and adds no Back', async () => {
    disk['docs/plan.md'] = file(
      'docs/plan.md',
      '# Plan\n\nTo [the part](#part-two).\n\n## Part two\n\nThere.\n',
    )
    known['docs/plan.md'] = {
      status: 'file',
      project: 'demo',
      relative: 'docs/plan.md',
      markdown: true,
    }
    await opened()
    await flushPromises()
    const asked = read.mock.calls.length
    await press('the part')
    await flushPromises()
    const target = blocks().find((block) => block.textContent?.includes('Part two'))
    expect(target?.classList).toContain('is-target')
    expect(document.activeElement).toBe(target)
    expect(read.mock.calls).toHaveLength(asked)
    expect(surface()?.querySelector('button[aria-label^="Back"]')).toBeNull()
  })

  it('a new reading from outside starts with nothing to go back to', async () => {
    disk['docs/one.md'] = file('docs/one.md', step('One', 'two.md'))
    disk['docs/two.md'] = file('docs/two.md', '# Two\n')
    known['docs/two.md'] = {
      status: 'file',
      project: 'demo',
      relative: 'docs/two.md',
      markdown: true,
    }
    const view = await opened('docs/one.md')
    await flushPromises()
    await press('the next')
    await flushPromises()
    expect(control('Back to docs/one.md')).toBeDefined()
    view.close()
    await flushPromises()
    view.open({ project: 'demo', path: 'docs/two.md', suffix: '' })
    await flushPromises()
    expect(surface()?.querySelector('button[aria-label^="Back"]')).toBeNull()
  })

  it('a path that is not there copies, and says so on the viewer own line', async () => {
    disk['docs/plan.md'] = file('docs/plan.md', 'See [gone](gone.md).\n')
    await opened()
    await flushPromises()
    await press('gone')
    await flushPromises()
    expect(copied).toHaveBeenCalledWith('gone.md')
    expect(status()).toBe('Path copied')
  })

  it('a path in the words is taken as in a card, and a link only from the document', async () => {
    disk['docs/plan.md'] = file('docs/plan.md', 'See `src/a.ts` and [the note](note.md).\n')
    await opened()
    await flushPromises()
    expect(resolve).toHaveBeenCalledWith({ project: 'demo', exact: false }, ['src/a.ts'])
    expect(resolve).toHaveBeenCalledWith({ project: 'demo', exact: true }, ['docs/note.md'])
  })

  it('a file in the text goes to the opener above, under the name it says now', async () => {
    const editor = ref('VS Code')
    const openFile = vi.fn(() => true)
    const view = await viewer(undefined, {
      say: vi.fn(),
      get editor() {
        return editor.value
      },
      openFile,
    })
    disk['docs/plan.md'] = file('docs/plan.md', 'See `src/a.ts:42` first.\n')
    known['src/a.ts'] = {
      status: 'file',
      project: 'demo',
      relative: 'src/a.ts',
      markdown: false,
    }
    view.open({ project: 'demo', path: 'docs/plan.md', suffix: '' })
    await flushPromises()
    await nextTick()
    expect(hintOf(link())).toBe('Open in VS Code: src/a.ts, line 42')
    editor.value = 'Cursor'
    await nextTick()
    expect(hintOf(link())).toBe('Open in Cursor: src/a.ts, line 42')
    link()?.click()
    await flushPromises()
    expect(openFile).toHaveBeenCalledWith({
      project: 'demo',
      path: 'src/a.ts',
      suffix: ':42',
      line: 42,
    })
    expect(view.place.value?.path).toBe('docs/plan.md')
  })

  it('the head copies the path from the project root', async () => {
    disk['docs/plan.md'] = file('docs/plan.md', PLAN)
    await opened()
    control('Copy the path docs/plan.md')?.click()
    await flushPromises()
    expect(copied).toHaveBeenCalledWith('docs/plan.md')
    expect(status()).toBe('Path copied')
  })

  // Gone in five seconds with the rest, a refusal went while it was read.
  it.each([
    ['what was done goes by itself', () => Promise.resolve(), 'Path copied', ''],
    [
      'why it was not stays',
      () => Promise.reject(new Error('no clipboard')),
      'Could not copy. Select the path by hand',
      'Could not copy. Select the path by hand',
    ],
  ] as const)('of what a press says, %s', async (_, clipboard, said, later) => {
    copied.mockImplementationOnce(clipboard)
    disk['docs/plan.md'] = file('docs/plan.md', PLAN)
    await opened()
    onTestFinished(() => void vi.useRealTimers())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    control('Copy the path docs/plan.md')?.click()
    await flushPromises()
    expect(status()).toBe(said)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(status()).toBe(later)
  })

  it('a work item in the text closes the document first, since it opens under it', async () => {
    const opensCard = vi.fn(() => expect(view.place.value).toBeNull())
    const view = await viewer(() => ({ title: 'Open MAIN-12', open: opensCard }))
    disk['docs/plan.md'] = file('docs/plan.md', 'About MAIN-12.\n')
    view.open({ project: 'demo', path: 'docs/plan.md', suffix: '' })
    await flushPromises()
    await nextTick()
    await press('MAIN-12')
    expect(opensCard).toHaveBeenCalledOnce()
    expect(surface()).toBeNull()
  })
})

const linkTitles = () =>
  [...(surface()?.querySelectorAll<HTMLElement>('.document-text .rich-reference') ?? [])].map(
    (button) => hintOf(button),
  )
const CONFIRMED = { status: 'file', project: 'demo', markdown: true }

describe('a link back into the document it stands in', () => {
  it.each([
    ['en', 'Go to #part-two in this document', 'Go to the start of this document'],
    ['ru', 'Перейти к #part-two в этом документе', 'Перейти к началу этого документа'],
  ] as const)('is named as going to that place, in %s', async (locale, toPlace, toStart) => {
    i18n.global.locale.value = locale
    disk['docs/plan.md'] = file(
      'docs/plan.md',
      '# Plan\n\n[there](#part-two) and [up](plan.md)\n\n## Part two\n',
    )
    known['docs/plan.md'] = { ...CONFIRMED, relative: 'docs/plan.md' }
    await opened()
    await flushPromises()
    expect(linkTitles()).toEqual([toPlace, toStart])
  })

  it('and one to another document still says it opens that', async () => {
    disk['docs/plan.md'] = file('docs/plan.md', '# Plan\n\n[notes](notes.md#a)\n')
    known['docs/notes.md'] = { ...CONFIRMED, relative: 'docs/notes.md' }
    await opened()
    await flushPromises()
    expect(linkTitles()).toEqual(['Open the document in Valkama: notes.md#a'])
  })
})
