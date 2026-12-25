/**
 * Free text as the reader sees it: markdown drawn without markup it did not
 * choose, and references that link only where a layer above says they resolve.
 */
import { defineComponent, h } from 'vue'
import type { PropType } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorReferenceScope from '@/widgets/work-item-inspector/components/InspectorReferenceScope.vue'

import { messages } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import type { ReferenceResolver } from '@/shared/lib/referenceLinks.ts'
import { copyDrawings, drawingsOf } from '@/shared/ui/drawnText.ts'
import RichText from '@/shared/ui/RichText.vue'

import { workItemFixture } from '../fixtures/workItem.ts'
import { hintOf } from '../support/hint.ts'

const i18n = () => createI18n({ legacy: false, locale: 'en', messages })

type Resolve = Parameters<typeof provideReferenceLinks>[0]

/** A text drawn on its own, with the words every page of the app has. */
const drawn = (source: string) =>
  mount(RichText, { props: { source }, global: { plugins: [i18n()] } })

/** One layer of reference links, as a page provides it, around whatever it holds. */
const Layer = defineComponent({
  props: { resolve: { type: Function as PropType<Resolve>, required: true } },
  setup(props, { slots }) {
    provideReferenceLinks((reference, parent) => props.resolve(reference, parent))
    return () => slots.default?.()
  },
})

function underLayer(source: string, resolve: Resolve) {
  return mount(Layer, {
    props: { resolve },
    slots: { default: () => h(RichText, { source }) },
    global: { plugins: [i18n()] },
  })
}

describe('RichText', () => {
  it('holds a command flag together in prose and code without changing selectable text', () => {
    const wrapper = drawn('Use `tool --max-count=20` or --space, then open the report.')
    expect(wrapper.findAll('.whole-word').map((flag) => flag.text())).toEqual([
      '--max-count',
      '--space',
    ])
    expect(wrapper.get('p').element.textContent).toBe(
      'Use tool --max-count=20 or --space, then open the report.',
    )
  })

  it('leaves a link with no preview as it was, and gives one with a preview no title', () => {
    const preview = { describe: () => 'Described', render: () => null }
    const wrapper = underLayer('See MAIN-12 and MAIN-13.', (reference) =>
      reference.kind === 'work-item'
        ? {
            title: `Open ${reference.value}`,
            open: () => {},
            ...(reference.value === 'MAIN-12' ? { preview } : {}),
          }
        : null,
    )
    const [held, plain] = wrapper.findAll('.rich-reference')
    expect(hintOf(held)).toBeUndefined()
    expect(held?.attributes('aria-description')).toBe('Open MAIN-12')
    expect(held?.attributes()).toHaveProperty('data-reference-preview')
    expect(held?.attributes()).not.toHaveProperty('data-grace-area-trigger')

    expect(hintOf(plain)).toBe('Open MAIN-13')
    expect(plain?.attributes('aria-description')).toBeUndefined()
    expect(plain?.attributes()).not.toHaveProperty('data-reference-preview')
    // The popup library's mark on it is its hint's, which the preview leaves alone.
    expect(plain?.attributes()).toHaveProperty('data-tooltip')
    // Its name is still its text: the preview adds no node to the line.
    expect(wrapper.text()).toBe('See MAIN-12 and MAIN-13.')
  })

  it('draws each construct as its element, and a heading below the section heading', () => {
    const wrapper = mount(RichText, {
      global: { plugins: [i18n()] },
      props: {
        source: [
          '# Title',
          'Some **bold**, *em*, ~~old~~ and `code`.',
          '- one\n- two',
          '1. first',
          '- [x] done',
          '> quoted',
          '```\nconst a = 1\n```',
          '| a | b |\n|---|--:|\n| 1 | 2 |',
          '---',
        ].join('\n\n'),
      },
    })
    expect(wrapper.findAll('h1, h2, h3, h4, h5, h6')).toHaveLength(0)
    expect(wrapper.get('.rich-heading').element.tagName).toBe('P')
    expect(wrapper.get('strong').text()).toBe('bold')
    expect(wrapper.get('em').text()).toBe('em')
    expect(wrapper.get('del').text()).toBe('old')
    expect(wrapper.get('p code').text()).toBe('code')
    expect(wrapper.findAll('ul > li').map((item) => item.text())).toEqual(['one', 'two', 'done'])
    expect(wrapper.get('ol > li').text()).toBe('first')
    const task = wrapper.get<HTMLInputElement>('input[type="checkbox"]')
    expect(task.element.checked).toBe(true)
    expect(task.element.disabled).toBe(true)
    expect(wrapper.find(`#${task.attributes('aria-labelledby')}`).text()).toBe('done')
    expect(wrapper.get('blockquote').text()).toBe('quoted')
    expect(wrapper.get('pre').text()).toBe('const a = 1')
    expect(wrapper.findAll('th').map((cell) => cell.text())).toEqual(['a', 'b'])
    expect(wrapper.findAll('td')[1]?.classes()).toContain('end')
    expect(wrapper.find('hr').exists()).toBe(true)
  })

  it('takes a bold line over a text for a heading, and no other bold', () => {
    const titles = (source: string) => {
      const wrapper = drawn(source)
      expect(wrapper.findAll('.rich-heading')).toHaveLength(0)
      return wrapper.findAll('.rich-title').map((line) => line.text())
    }
    expect(titles(['**What changed**', 'One thing.', '**Checks**', '- all'].join('\n\n'))).toEqual([
      'What changed',
      'Checks',
    ])
    // Said in the middle of a text, or last with nothing under it, it is only said loudly.
    expect(titles(['**Bold** and more.', 'Text.', '**Do not merge**'].join('\n\n'))).toEqual([])
  })

  it('keeps a line break written as one', () => {
    const wrapper = drawn('first line\nsecond line')
    expect(wrapper.findAll('p')).toHaveLength(1)
    expect(wrapper.findAll('br')).toHaveLength(1)
  })

  it('never renders raw HTML, and shows it as the text it was', () => {
    const source = '<img src=x onerror="alert(1)"> <script>alert(1)</script> <b>bold</b>'
    const wrapper = drawn(source)
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.find('b').exists()).toBe(false)
    expect(wrapper.text()).toBe(source)
  })

  it('neutralises javascript: and data: links and opens a safe one outside the app', () => {
    const wrapper = mount(RichText, {
      global: { plugins: [i18n()] },
      props: {
        source:
          '[bad](javascript:alert(1)) [worse](data:text/html,x) [good](https://example.org/a)',
      },
    })
    const links = wrapper.findAll('a')
    expect(links).toHaveLength(1)
    expect(links[0]?.attributes()).toMatchObject({
      href: 'https://example.org/a',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
    expect(wrapper.text()).toBe('bad worse good')
  })

  it('is plain text for every reference when nothing above resolves one', () => {
    const wrapper = drawn('MAIN-12 at a1b2c3d')
    expect(wrapper.find('.rich-reference').exists()).toBe(false)
    expect(wrapper.text()).toBe('MAIN-12 at a1b2c3d')
  })

  it('links a reference only where its layer resolves it, and opens what the layer says', async () => {
    const open = vi.fn()
    const wrapper = underLayer('MAIN-12, SHA-256 and `a1b2c3d` with ffffff1', (reference) =>
      reference.value === 'MAIN-12' || reference.value === 'a1b2c3d'
        ? { title: `Open ${reference.value}`, open: () => open(reference.value) }
        : null,
    )
    const buttons = wrapper.findAll('.rich-reference')
    expect(buttons.map((button) => button.text())).toEqual(['MAIN-12', 'a1b2c3d'])
    expect(hintOf(buttons[0])).toBe('Open MAIN-12')
    // An id is compared character by character and set in the metadata font.
    expect(buttons[0]?.classes()).not.toContain('identifier')
    // Written as code, it keeps the code's face and drops its ground: a link has one look.
    expect(buttons[1]?.classes()).toContain('identifier')
    expect(buttons[1]?.get('.rich-path').text()).toBe('a1b2c3d')
    expect(buttons[1]?.find('.rich-code').exists()).toBe(false)
    expect(wrapper.text()).toBe('MAIN-12, SHA-256 and a1b2c3d with ffffff1')
    await buttons[1]?.trigger('click')
    expect(open).toHaveBeenCalledExactlyOnceWith('a1b2c3d')
  })

  it('stands for its plain words, so the whole words over it cut are a copy of its drawing', () => {
    const source = '`store.read` keeps **every** scope, as MAIN-12 asked'
    const words = 'store.read keeps every scope, as MAIN-12 asked'
    const wrapper = mount(Layer, {
      props: {
        resolve: (reference) =>
          reference.value === 'MAIN-12' ? { title: 'Open MAIN-12', open: () => {} } : null,
      },
      // A preview's paragraph, the element whose hint gives the plain words.
      slots: { default: () => h('p', { id: 'preview' }, [h(RichText, { source, inline: true })]) },
      global: { plugins: [i18n()] },
    })
    const anchor = wrapper.get('#preview').element
    const drawing = wrapper.get('.rich-text').element
    expect(drawingsOf(anchor, words)).toEqual([drawing])
    // A hint of other words than it draws is laid as its own text.
    expect(drawingsOf(anchor, source)).toBeNull()

    const copy = document.createElement('span')
    copyDrawings(copy, [drawing])
    expect(copy.textContent).toBe(words)
    expect(Array.from(copy.querySelectorAll('code.rich-code'), (code) => code.textContent)).toEqual(
      ['store.read'],
    )
    expect(copy.querySelector('strong')?.textContent).toBe('every')
    // The reference is drawn as the link it is on the page, which a key, a press or a reader
    // reaches only there.
    const link = copy.querySelector('.rich-reference')
    expect(wrapper.get('.rich-reference').attributes()).toHaveProperty('tabindex')
    expect(link?.textContent).toBe('MAIN-12')
    expect(
      link
        ?.getAttributeNames()
        .filter((name) => /^(tabindex|href|role|aria-|data-tooltip)/u.test(name)),
    ).toEqual([])
    // Rich text is no title's runs, which a copy and a find read with their backticks.
    expect(copy.dataset.textRuns).toBeUndefined()
  })

  it('stands for its plain words drawn as blocks too', () => {
    const source = 'First `one`\n\n- two'
    const wrapper = drawn(source)
    expect(drawingsOf(wrapper.element, 'First one two')).toEqual([wrapper.element])
  })
})

describe('the card layer of reference links', () => {
  const item = {
    ...workItemFixture('Task', 1),
    commits: [
      {
        repository: 'repo',
        display_name: 'Repo',
        hash: 'a1b2c3d4e5',
        subject: 'fix: one thing',
        committed_at: '2026-08-27T18:00:00Z',
        session: '',
        agent: '',
        attached_by: 'server' as const,
        label: '',
      },
    ],
  }

  function inCard(source: string, above: ReferenceResolver) {
    return mount(Layer, {
      props: { resolve: (reference: Parameters<ReferenceResolver>[0]) => above(reference) },
      slots: {
        default: () =>
          h(InspectorReferenceScope, { item }, { default: () => h(RichText, { source }) }),
      },
      global: { plugins: [i18n()], stubs: { InspectorCommitPeek: true } },
    })
  }

  it('opens its own space through the card, leaves another space to the shell and itself as text', async () => {
    const shellOpen = vi.fn()
    const wrapper = inCard('QA-320 QA-7 OTHER-3 a1b2c3d ffffff1', (reference) =>
      reference.kind === 'work-item'
        ? { title: reference.value, open: () => shellOpen(reference.value) }
        : null,
    )
    const buttons = wrapper.findAll('.rich-reference')
    // The card's own reference is not a link; a hash links only as a commit it carries.
    expect(buttons.map((button) => button.text())).toEqual(['QA-7', 'OTHER-3', 'a1b2c3d'])
    await buttons[0]?.trigger('click')
    expect(shellOpen).not.toHaveBeenCalled()
    expect(wrapper.findComponent(InspectorReferenceScope).emitted('open')).toEqual([['QA-7']])
    await buttons[1]?.trigger('click')
    expect(shellOpen).toHaveBeenCalledExactlyOnceWith('OTHER-3')
    await buttons[2]?.trigger('click')
    expect(wrapper.findComponent({ name: 'InspectorCommitPeek' }).exists()).toBe(true)
  })
})
