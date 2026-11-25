/**
 * What `v-tooltip` tells assistive technology, as `title` did before it: the element's name
 * when nothing else names it, its description when it says more than the name, and nothing
 * when it would only repeat the name. Leaving the page takes back all it wrote. Every hint
 * states its kind, and one that states none is no hint.
 */
import { defineComponent, effectScope, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCutTextStops } from '@/shared/ui/cutTextStops.ts'
import {
  textIsClipped,
  tooltipAnchorOf,
  tooltipDescriptions,
  tooltipOf,
  vTooltip,
} from '@/shared/ui/tooltipAnchors.ts'

function host(template: string, state: Record<string, unknown> = {}) {
  const values = Object.fromEntries(Object.entries(state).map(([key, value]) => [key, ref(value)]))
  const wrapper = mount(
    defineComponent({ directives: { tooltip: vTooltip }, setup: () => values, template }),
    { attachTo: document.body },
  )
  return { values, wrapper }
}

const described = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => tooltipDescriptions.get(id))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('v-tooltip for assistive technology', () => {
  it('names an icon-only control that nothing else names', () => {
    const { wrapper } = host(
      '<button v-tooltip.name="\'Refresh now\'"><svg aria-hidden="true" /></button>',
    )
    const button = wrapper.get('button').element
    expect(button.getAttribute('aria-label')).toBe('Refresh now')
    expect(button.hasAttribute('aria-describedby')).toBe(false)
  })

  it('describes a named control when it says more than the name', () => {
    const { wrapper } = host('<button v-tooltip.detail="\'Go to Work\'">Valkama</button>')
    const button = wrapper.get('button').element
    expect(button.hasAttribute('aria-label')).toBe(false)
    expect(described(button)).toEqual(['Go to Work'])
  })

  it('adds nothing when the value a separator reads out already says the hint', async () => {
    const { values, wrapper } = host(
      '<div role="separator" tabindex="0" aria-label="Document" :aria-valuetext="value" v-tooltip.detail="hint" />',
      { hint: 'Folded. Enter shows it again', value: 'Folded. Enter shows it again' },
    )
    const edge = wrapper.get('[role="separator"]').element
    expect(edge.hasAttribute('aria-describedby')).toBe(false)
    expect(tooltipOf(edge)?.text).toBe('Folded. Enter shows it again')
    // Once the value says something else, the hint is described again.
    values.value.value = '40%'
    values.hint.value = 'Drag to resize'
    await nextTick()
    expect(described(edge)).toEqual(['Drag to resize'])
  })

  it('adds nothing when every word is already in the name', () => {
    const { wrapper } = host(
      '<a href="#" aria-label="MAIN-12 Answer a review — working, 2 agents" v-tooltip.clipped="hint">12 Answer a review</a>',
      { hint: 'MAIN-12 Answer a review\nworking, 2 agents' },
    )
    const link = wrapper.get('a').element
    expect(link.getAttribute('aria-label')).toBe('MAIN-12 Answer a review — working, 2 agents')
    expect(link.hasAttribute('aria-describedby')).toBe(false)
    expect(tooltipOf(link)?.text).toBe('MAIN-12 Answer a review\nworking, 2 agents')
  })

  it('keeps the description the template writes beside its own, through an update', async () => {
    const { values, wrapper } = host(
      '<button :aria-describedby="note" v-tooltip.detail="hint">Reconnecting</button><p id="note-1">x</p><p id="note-2">y</p>',
      { hint: 'No connection. Refresh now', note: 'note-1' },
    )
    const button = wrapper.get('button').element
    expect(button.getAttribute('aria-describedby')?.split(' ')[0]).toBe('note-1')
    expect(described(button).slice(1)).toEqual(['No connection. Refresh now'])
    values.note.value = 'note-2'
    values.hint.value = 'Still no connection. Refresh now'
    await nextTick()
    expect(button.getAttribute('aria-describedby')?.split(' ')[0]).toBe('note-2')
    expect(described(button).slice(1)).toEqual(['Still no connection. Refresh now'])
  })

  it('reads its kind and dynamic text, a side only where one is written, and an empty text is no hint', async () => {
    const { values, wrapper } = host(
      '<a href="#" v-tooltip:right.clipped="name"><b>{{ name }}</b></a><span v-tooltip.detail="{ text: hint, clipped: cut }">s</span>',
      { name: 'MAIN · A space with a long name', hint: 'Why', cut: false },
    )
    const link = wrapper.get('a').element
    const span = wrapper.get('span').element
    // A side is an exception the UI-system guard registers; a hint that writes none asks for none.
    expect(tooltipOf(link)).toMatchObject({
      asked: { align: 'center', side: 'right' },
      kind: 'clipped',
      clipped: true,
    })
    expect(tooltipOf(span)).toMatchObject({
      asked: null,
      kind: 'detail',
      clipped: false,
      text: 'Why',
    })
    expect(span.dataset.tooltip).toBe('Why')
    expect(span.dataset.tooltipKind).toBe('detail')
    expect(tooltipAnchorOf(link.querySelector('b'))).toBe(link)
    // A detail decided as the page runs to wait for its element to be cut.
    values.cut.value = true
    values.name.value = ''
    await nextTick()
    expect(tooltipOf(span)?.clipped).toBe(true)
    expect(tooltipOf(link)).toBeUndefined()
    expect(link.dataset.tooltip).toBeUndefined()
    expect(link.dataset.tooltipKind).toBeUndefined()
  })

  it('keeps a detail’s own words apart, and with no detail makes them a clipped hint', async () => {
    const { values, wrapper } = host(
      '<span v-tooltip.detail="{ text: detail, words: name }" aria-label="Copy">{{ name }}</span>',
      { detail: 'Copy the path', name: 'docs/a/long/path.md' },
    )
    const span = wrapper.get('span').element
    // The words are the element's own: they show only while cut, and are never its description.
    expect(tooltipOf(span)).toMatchObject({
      kind: 'detail',
      clipped: false,
      text: 'Copy the path',
      words: 'docs/a/long/path.md',
    })
    expect(span.dataset.tooltip).toBe('Copy the path')
    expect(described(span)).toEqual(['Copy the path'])
    values.detail.value = ''
    await nextTick()
    expect(tooltipOf(span)).toMatchObject({
      kind: 'detail',
      clipped: true,
      text: 'docs/a/long/path.md',
      words: '',
    })
  })

  it('shows nothing for a hint that states no kind', () => {
    const { wrapper } = host(
      '<button v-tooltip="\'Refresh now\'"><svg aria-hidden="true" /></button>',
    )
    const button = wrapper.get('button').element
    expect(tooltipOf(button)).toBeUndefined()
    expect(button.dataset.tooltip).toBeUndefined()
    expect(button.hasAttribute('aria-label')).toBe(false)
  })

  it('draws a note as a line of its own and gives both lines to assistive technology', () => {
    const { wrapper } = host(
      '<button aria-label="claude · 5937aa01" v-tooltip.detail="{ text: \'Open in VS Code\', note: \'running\' }">claude · 5937aa01</button>',
    )
    const button = wrapper.get('button').element
    expect(tooltipOf(button)).toMatchObject({ text: 'Open in VS Code', note: 'running' })
    expect(button.dataset.tooltip).toBe('Open in VS Code\nrunning')
    expect(described(button)).toEqual(['Open in VS Code\nrunning'])
  })

  it('takes back what it wrote when the element leaves', () => {
    const { wrapper } = host(
      '<div><button v-tooltip.name="\'Pin\'"><svg aria-hidden="true" /></button><button v-tooltip.detail="\'Go to Work\'">Valkama</button></div>',
    )
    const [icon, named] = wrapper.findAll('button').map((each) => each.element)
    const id = named.getAttribute('aria-describedby') ?? ''
    expect(tooltipDescriptions.has(id)).toBe(true)
    wrapper.unmount()
    expect(icon.hasAttribute('aria-label')).toBe(false)
    expect(named.hasAttribute('aria-describedby')).toBe(false)
    expect(tooltipDescriptions.has(id)).toBe(false)
  })
})

/**
 * A box that holds more than it shows, as a browser would measure it: 100px wide and 200px of
 * what it holds, of which its text is laid out `text` pixels wide from its start.
 */
function overflowing(element: HTMLElement, text = 200) {
  element.style.overflowX = 'hidden'
  Object.defineProperty(element, 'scrollWidth', { value: 200 })
  Object.defineProperty(element, 'clientWidth', { value: 100 })
  element.getBoundingClientRect = () => rect(100)
  element.dataset.textWidth = String(text)
}

/** A line's box from the left edge, `width` wide and one line tall. */
const rect = (width: number) =>
  ({ left: 0, right: width, top: 0, bottom: 16, width, height: 16, x: 0, y: 0 }) as DOMRect

/** A text's line laid out as wide as the box it stands in says (`overflowing`). */
function layOutLines() {
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function laidOut(this: Range) {
    const box = this.startContainer.parentElement?.closest<HTMLElement>('[data-text-width]')
    return [rect(Number(box?.dataset.textWidth ?? 0))] as unknown as DOMRectList
  })
}

describe('textIsClipped', () => {
  // jsdom lays out nothing: a text's line is as wide as the box it stands in says (`overflowing`).
  beforeEach(() => {
    layOutLines()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not count what a box holds past its edge when its text stands inside it', () => {
    // As a press's hit area stands past a name that fits: more is held than shown, and no text.
    document.body.innerHTML =
      '<span id="whole">claude-sonnet-5-5 · high</span><span id="cut">claude-sonnet-5-5 · medium</span>'
    const [whole, cut] = ['#whole', '#cut'].map(
      (selector) => document.querySelector<HTMLElement>(selector) as HTMLElement,
    )
    if (!whole || !cut) throw new Error('the boxes are missing')
    overflowing(whole, 90)
    overflowing(cut, 140)
    expect(textIsClipped(whole)).toBe(false)
    expect(textIsClipped(cut)).toBe(true)
  })

  it('counts a line laid out half a pixel past its box, which the browser ends in an ellipsis', () => {
    // A one-line name 0.5px wider than its box reads «…» on the screen; one as wide as its box
    // reads whole.
    document.body.innerHTML = '<span id="past">f00d · not placed</span><span id="flush">f00d</span>'
    const [past, flush] = ['#past', '#flush'].map(
      (selector) => document.querySelector<HTMLElement>(selector) as HTMLElement,
    )
    if (!past || !flush) throw new Error('the boxes are missing')
    overflowing(past, 100.5)
    overflowing(flush, 100)
    expect(textIsClipped(past)).toBe(true)
    expect(textIsClipped(flush)).toBe(false)
  })

  it('counts a label hidden for want of room, and not the copy kept for a screen reader', () => {
    document.body.innerHTML =
      '<button id="narrow">+<span class="label">Create</span></button><span id="short">MAIN-12<span class="visually-hidden">Waiting on MAIN-12</span></span>'
    const label = document.querySelector<HTMLElement>('.label')
    const copy = document.querySelector<HTMLElement>('.visually-hidden')
    if (!label || !copy) throw new Error('the boxes are missing')
    overflowing(label)
    overflowing(copy)
    expect(textIsClipped(document.querySelector<HTMLElement>('#narrow') as HTMLElement)).toBe(true)
    expect(textIsClipped(document.querySelector<HTMLElement>('#short') as HTMLElement)).toBe(false)
  })
})

const tab = (shiftKey = false) =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }))
const press = (on: Element = document.body) =>
  on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
const stops = () =>
  [...document.querySelectorAll<HTMLElement>('[data-case]')]
    .filter((element) => element.getAttribute('tabindex') === '0')
    .map((element) => element.dataset.case)

/** Every case wears the words a long name would, and is cut but `whole`. */
function cases() {
  const { wrapper } = host(
    `<div>
    <span data-case="cut" v-tooltip.clipped="words">{{ words }}</span>
    <span data-case="whole" v-tooltip.clipped="words">{{ words }}</span>
    <p data-case="words" v-tooltip.detail="{ text: 'Ran for an hour', words }">{{ words }}</p>
    <button data-case="button" v-tooltip.clipped="words">{{ words }}</button>
    <button><span data-case="in-button" v-tooltip.clipped="words">{{ words }}</span></button>
    <span data-case="holds-press" v-tooltip.clipped="words"><a href="#a">{{ words }}</a></span>
    <div role="listbox"><div role="option"><span data-case="in-option" v-tooltip.clipped="words">{{ words }}</span></div></div>
    <table><tr tabindex="-1"><td data-case="in-row" v-tooltip.clipped="words">{{ words }}</td></tr></table>
    <h2 data-case="own-tabindex" tabindex="-1" v-tooltip.clipped="words">{{ words }}</h2>
    <div aria-hidden="true"><span data-case="hidden" v-tooltip.clipped="words">{{ words }}</span></div>
    <article tabindex="-1"><p data-case="in-landing" v-tooltip.clipped="words">{{ words }}</p></article>
  </div>`,
    { words: 'Rover telemetry and ground station planning' },
  )
  for (const element of document.querySelectorAll<HTMLElement>('[data-case]'))
    if (element.dataset.case !== 'whole') overflowing(element)
  overflowing(document.querySelector<HTMLElement>('[data-case="whole"]') as HTMLElement, 90)
  return wrapper
}

describe('a cut text that is no control, as a stop of the keyboard walk (`cutTextStops`)', () => {
  // As `textIsClipped` above: jsdom lays out nothing, so a cut is a box that says it is cut. The
  // rule lives as long as the window's hint host, which it is run in here.
  let rule = effectScope()
  beforeEach(() => {
    rule = effectScope()
    layOutLines()
    rule.run(useCutTextStops)
  })
  afterEach(() => {
    rule.stop()
    vi.restoreAllMocks()
  })

  it('is a stop from a Tab, either way, while it is cut, and only where nothing presses it', () => {
    const wrapper = cases()
    expect(stops(), 'none before the keyboard walks').toEqual([])
    tab()
    expect(stops()).toEqual(['cut', 'words', 'in-landing'])
    tab(true)
    expect(stops(), 'Shift+Tab settles them as Tab does').toEqual(['cut', 'words', 'in-landing'])
    // A control's own tabindex is the page's, never this rule's.
    expect(document.querySelector('[data-case="own-tabindex"]')?.getAttribute('tabindex')).toBe(
      '-1',
    )
    wrapper.unmount()
  })

  it('gains no name and no description of its own, so its words are heard once', () => {
    const wrapper = cases()
    const cut = document.querySelector<HTMLElement>('[data-case="cut"]') as HTMLElement
    tab()
    expect(cut.getAttribute('tabindex')).toBe('0')
    expect(cut.hasAttribute('aria-label')).toBe(false)
    expect(cut.hasAttribute('aria-describedby')).toBe(false)
    wrapper.unmount()
  })

  it('stops being one when its words stand whole, at the next Tab', () => {
    const wrapper = cases()
    tab()
    const cut = document.querySelector<HTMLElement>('[data-case="cut"]') as HTMLElement
    expect(cut.getAttribute('tabindex')).toBe('0')
    cut.dataset.textWidth = '90'
    tab()
    expect(cut.hasAttribute('tabindex')).toBe(false)
    wrapper.unmount()
  })

  it('goes with a press, so the press gives focus where it gave it before', () => {
    const wrapper = cases()
    tab()
    press()
    expect(stops()).toEqual([])
    wrapper.unmount()
  })

  it('goes from under focus with a press on it, so the press focuses what it did before', () => {
    const wrapper = cases()
    tab()
    const cut = document.querySelector<HTMLElement>('[data-case="cut"]') as HTMLElement
    cut.focus()
    press(cut)
    expect(cut.hasAttribute('tabindex')).toBe(false)
    wrapper.unmount()
  })

  it('stays a stop while focus stands on it, and settles as focus leaves', () => {
    const wrapper = cases()
    tab()
    const cut = document.querySelector<HTMLElement>('[data-case="cut"]') as HTMLElement
    cut.focus()
    cut.dataset.textWidth = '90'
    tab()
    expect(cut.getAttribute('tabindex'), 'whole under focus, it keeps focus').toBe('0')
    cut.blur()
    expect(cut.hasAttribute('tabindex'), 'whole, once focus left').toBe(false)
    wrapper.unmount()
  })

  it('is no stop once its hint goes, at the next Tab', async () => {
    const { values, wrapper } = host('<span v-tooltip.clipped="words">{{ words }}</span>', {
      words: 'Rover telemetry and ground station planning',
    })
    const span = wrapper.get('span').element as HTMLElement
    overflowing(span)
    tab()
    expect(span.getAttribute('tabindex')).toBe('0')
    values.words.value = ''
    await nextTick()
    tab()
    expect(span.hasAttribute('tabindex')).toBe(false)
    wrapper.unmount()
  })
})
