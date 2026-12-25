/**
 * Focus a key brings onto a control shows the cut words it holds as its own (`focusAnchorOf`): a
 * tree's row its title, a cell its own, a press the title in it, any control the words of what
 * labels or describes it, while a control's own hint, the words of a control inside it, and what a
 * field, a list or a landing holds stay out of it.
 */
import { nextTick } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LINE_END } from '@/shared/ui/drawnText.ts'
import {
  cutTogetherOf,
  focusAnchorOf,
  focusDetailsOf,
  shownBetween,
} from '@/shared/ui/focusWords.ts'
import { textIsClipped } from '@/shared/ui/tooltipAnchors.ts'

import { host, layOutLines, overflowing } from '../support/cutText.ts'

const words = 'Rover telemetry and ground station planning'
const holder = 'reviewer of the night shift'
const at = (selector: string) => document.querySelector<HTMLElement>(selector) as HTMLElement
const anchorOf = (selector: string) => focusAnchorOf(at(selector))?.dataset.case ?? null

/** A tree's row, a press holding a cut title, and what holds words that are not its own. */
function controls() {
  const { wrapper } = host(
    `<div>
    <table role="treegrid"><tbody><tr data-case="row" tabindex="0">
      <td data-case="work" tabindex="-1"><span>MAIN-1</span><span data-case="title" v-tooltip.clipped="words">{{ words }}</span></td>
      <td data-case="state" tabindex="-1">Open</td>
      <td data-case="holder-cell" tabindex="-1"><span data-case="holder" v-tooltip.clipped="holder">{{ holder }}</span></td>
    </tr></tbody></table>
    <button data-case="press"><span data-case="press-title" v-tooltip.clipped="words">{{ words }}</span></button>
    <button data-case="own" v-tooltip.detail="'Goes home'"><span data-case="own-title" v-tooltip.clipped="words">{{ words }}</span></button>
    <div role="row" data-case="holds-press" tabindex="0"><button data-case="inner" v-tooltip.clipped="words">{{ words }}</button></div>
    <button data-case="words-detail"><span data-case="lead" v-tooltip.detail="{ text: 'Ran for an hour', words }">{{ words }}</span></button>
    <article data-case="landing" tabindex="-1"><p data-case="landing-text" v-tooltip.clipped="words">{{ words }}</p></article>
    <div role="listbox" data-case="listbox" tabindex="0"><div role="option"><span data-case="option-text" v-tooltip.clipped="words">{{ words }}</span></div></div>
    <div data-case="field" role="textbox" contenteditable="true"><span data-case="field-text" v-tooltip.clipped="words">{{ words }}</span></div>
  </div>`,
    { holder, words },
  )
  for (const element of document.querySelectorAll<HTMLElement>('[data-tooltip]'))
    overflowing(element)
  return wrapper
}

/** Controls whose cut words stand beside them, in what labels or describes them. */
function labelled() {
  const { wrapper } = host(
    `<div>
    <label><input data-case="radio" type="radio" aria-labelledby="keep-name" /><span id="keep-name">Keep it</span>
      <button data-case="why">Why <span data-case="why-words" v-tooltip.clipped="words">{{ words }}</span></button>
      <span data-case="excerpt" v-tooltip.clipped="words">{{ words }}</span></label>
    <input data-case="field" id="queue-field" /><label for="queue-field"><span data-case="field-label" v-tooltip.clipped="words">{{ words }}</span></label>
    <div role="radiogroup"><input data-case="described" type="radio" aria-describedby="folder" /><span id="folder" data-case="folder" v-tooltip.clipped="words">{{ words }}</span></div>
    <button data-case="named" aria-labelledby="named-title">+</button><h3 id="named-title"><span data-case="title" v-tooltip.clipped="words">{{ words }}</span></h3>
    <button data-case="both" aria-describedby="after"><span data-case="inside" v-tooltip.clipped="words">{{ words }}</span></button><span id="after" data-case="after" v-tooltip.clipped="holder">{{ holder }}</span>
    <article data-case="landing" tabindex="-1" aria-labelledby="landing-heading"><h2 id="landing-heading" data-case="heading" v-tooltip.clipped="words">{{ words }}</h2></article>
  </div>`,
    { holder, words },
  )
  for (const element of document.querySelectorAll<HTMLElement>('[data-tooltip]'))
    overflowing(element)
  return wrapper
}

describe('focus on a control shows the cut words it holds as its own (`focusAnchorOf`)', () => {
  // jsdom lays out nothing, so a cut is a box that says it is cut (`overflowing`).
  beforeEach(() => {
    layOutLines()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the first cut text a row holds, in reading order, and a cell its own', () => {
    const wrapper = controls()
    expect(anchorOf('[data-case="row"]'), 'the row: its title').toBe('title')
    expect(anchorOf('[data-case="work"]'), 'the title’s cell').toBe('title')
    expect(anchorOf('[data-case="holder-cell"]'), 'the holder’s cell').toBe('holder')
    expect(anchorOf('[data-case="state"]'), 'a cell that cuts nothing').toBeNull()
    at('[data-case="title"]').dataset.textWidth = '90'
    expect(anchorOf('[data-case="row"]'), 'the title whole: the next cut one').toBe('holder')
    at('[data-case="holder"]').dataset.textWidth = '90'
    expect(anchorOf('[data-case="row"]'), 'all whole: none').toBeNull()
    wrapper.unmount()
  })

  it('shows the cut words a press holds, and a detail on words whether or not they are cut', () => {
    const wrapper = controls()
    expect(anchorOf('[data-case="press"]')).toBe('press-title')
    expect(anchorOf('[data-case="words-detail"]')).toBe('lead')
    at('[data-case="lead"]').dataset.textWidth = '90'
    // The owner's decision that focus on a control shows every detail it holds (DESIGN.md, Hints).
    expect(anchorOf('[data-case="words-detail"]'), 'its words whole: still its detail').toBe('lead')
    wrapper.unmount()
  })

  it('keeps a control’s own hint, and the words of a control inside it to that control', () => {
    const wrapper = controls()
    expect(anchorOf('[data-case="own"]'), 'a press with a hint of its own shows that').toBe('own')
    expect(
      anchorOf('[data-case="holds-press"]'),
      'a press inside a row speaks for itself',
    ).toBeNull()
    expect(anchorOf('[data-case="inner"]')).toBe('inner')
    wrapper.unmount()
  })

  it('shows the cut words of what labels or describes a control, beside it', () => {
    const wrapper = labelled()
    expect(anchorOf('[data-case="radio"]'), 'a radio: the excerpt in the label around it').toBe(
      'excerpt',
    )
    expect(anchorOf('[data-case="field"]'), 'a field: its label for it').toBe('field-label')
    expect(anchorOf('[data-case="described"]'), 'a radio: what describes it').toBe('folder')
    expect(anchorOf('[data-case="named"]'), 'a press: what names it').toBe('title')
    expect(anchorOf('[data-case="both"]'), 'in it before what describes it').toBe('inside')
    at('[data-case="inside"]').dataset.textWidth = '90'
    expect(anchorOf('[data-case="both"]'), 'that whole: what describes it').toBe('after')
    at('[data-case="excerpt"]').dataset.textWidth = '90'
    expect(
      anchorOf('[data-case="radio"]'),
      'the excerpt whole: a press’s words in the label stay that press’s',
    ).toBeNull()
    expect(anchorOf('[data-case="why"]'), 'whose focus shows them').toBe('why-words')
    expect(anchorOf('[data-case="landing"]'), 'a landing named by a cut heading').toBeNull()
    expect(textIsClipped(at('[data-case="heading"]')), 'which is cut').toBe(true)
    wrapper.unmount()
  })

  it('stands on the row a field or a list names as highlighted, and shows only that row’s words', async () => {
    const { values, wrapper } = host(
      `<div>
      <label for="find"><span data-case="field-label" v-tooltip.clipped="words">{{ words }}</span></label>
      <input data-case="field" id="find" role="combobox" :aria-activedescendant="active" />
      <div role="listbox">
        <div role="option" id="first"><span>MAIN-1</span><span data-case="first-title" v-tooltip.clipped="words">{{ words }}</span><span data-case="first-detail" v-tooltip.clipped="holder">{{ holder }}</span></div>
        <div role="option" id="choice" data-case="choice" v-tooltip.detail="'Every label at once'">All of them</div>
      </div>
      <div role="listbox" data-case="list" tabindex="0" aria-activedescendant="second"><div role="option" id="second"><span data-case="second-title" v-tooltip.clipped="words">{{ words }}</span></div></div>
    </div>`,
      { active: 'first', holder, words },
    )
    for (const element of document.querySelectorAll<HTMLElement>('[data-tooltip]'))
      overflowing(element)
    expect(anchorOf('[data-case="field"]'), 'the row’s first cut text').toBe('first-title')
    expect(anchorOf('[data-case="list"]'), 'a list naming its own highlighted row').toBe(
      'second-title',
    )
    at('[data-case="first-title"]').dataset.textWidth = '90'
    expect(anchorOf('[data-case="field"]'), 'the title whole: the next cut one').toBe(
      'first-detail',
    )
    at('[data-case="first-detail"]').dataset.textWidth = '90'
    expect(
      anchorOf('[data-case="field"]'),
      'a row all whole: none, not the field’s label',
    ).toBeNull()
    // A highlighted row's own detail shows, as focus on the row itself would show it: before,
    // a Work filter's choice said what it lets through to the pointer alone.
    values.active.value = 'choice'
    await nextTick()
    expect(anchorOf('[data-case="field"]'), 'a row’s own detail').toBe('choice')
    // The present control: the same field with no highlighted row shows its label's words.
    values.active.value = undefined
    await nextTick()
    expect(anchorOf('[data-case="field"]'), 'no row: the field’s label').toBe('field-label')
    values.active.value = 'gone'
    await nextTick()
    expect(anchorOf('[data-case="field"]'), 'a row the page lacks: the field’s label').toBe(
      'field-label',
    )
    wrapper.unmount()
  })

  it('shows nothing for what holds other words than its own: a landing, a list, a field', () => {
    const wrapper = controls()
    expect(anchorOf('[data-case="landing"]')).toBeNull()
    expect(anchorOf('[data-case="listbox"]')).toBeNull()
    expect(anchorOf('[data-case="field"]')).toBeNull()
    // The present control: each of their texts is cut and says its words whole.
    for (const text of ['landing-text', 'option-text', 'field-text'])
      expect(textIsClipped(at(`[data-case="${text}"]`)), text).toBe(true)
    wrapper.unmount()
  })
})

const together = (selector: string) => cutTogetherOf(at(selector)).map((text) => text.dataset.case)

/** A side panel's link: its goal, a mark between, its title and a word after them. */
function links() {
  const { wrapper } = host(
    `<div>
    <a href="#work" data-case="link"><span data-case="goal" v-tooltip.clipped="words">{{ words }}</span><span aria-hidden="true">›</span><span data-case="title" v-tooltip.clipped="holder">{{ holder }}</span><span data-case="word" v-tooltip.clipped="'Open'">Open</span></a>
    <button data-case="press"><span data-case="lead" v-tooltip.clipped="words">{{ words }}</span><span data-case="middle" v-tooltip.clipped="'Open'">Open</span><span class="visually-hidden">, by</span><span data-case="tail" v-tooltip.clipped="holder">{{ holder }}</span></button>
    <button data-case="own" v-tooltip.detail="'Goes home'"><span data-case="own-name" v-tooltip.clipped="words">{{ words }}</span><span data-case="own-note" v-tooltip.clipped="holder">{{ holder }}</span></button>
    <input data-case="field" role="combobox" :aria-activedescendant="active" />
    <div role="listbox"><div role="option" id="file"><span data-case="name" v-tooltip.clipped="words">{{ words }}</span><span data-case="path" v-tooltip.clipped="holder">{{ holder }}</span></div></div>
  </div>`,
    { active: 'file', holder, words },
  )
  for (const element of document.querySelectorAll<HTMLElement>('[data-tooltip]'))
    overflowing(element)
  for (const whole of ['word', 'middle']) at(`[data-case="${whole}"]`).dataset.textWidth = '20'
  return wrapper
}

describe('focus lays a control’s several cut texts together (`cutTogetherOf`, `shownBetween`)', () => {
  beforeEach(() => {
    layOutLines()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('lays every own text from the first cut one to the last, a whole one between them too', () => {
    const wrapper = links()
    expect(
      together('[data-case="link"]'),
      'the goal and the title, not the whole word after',
    ).toEqual(['goal', 'title'])
    expect(together('[data-case="press"]'), 'a whole text between two cut ones').toEqual([
      'lead',
      'middle',
      'tail',
    ])
    expect(together('[data-case="field"]'), 'the highlighted row a field names').toEqual([
      'name',
      'path',
    ])
    expect(focusAnchorOf(at('[data-case="link"]'))?.dataset.case, 'laid from the first').toBe(
      'goal',
    )
    wrapper.unmount()
  })

  it('lays none together where one or none is cut, or the control has a hint of its own', () => {
    const wrapper = links()
    expect(together('[data-case="own"]'), 'its own hint speaks for it').toEqual([])
    at('[data-case="title"]').dataset.textWidth = '90'
    expect(together('[data-case="link"]'), 'one cut: its words alone').toEqual([])
    expect(focusAnchorOf(at('[data-case="link"]'))?.dataset.case).toBe('goal')
    at('[data-case="goal"]').dataset.textWidth = '90'
    expect(together('[data-case="link"]'), 'none cut').toEqual([])
    wrapper.unmount()
  })

  it('keeps apart the cut texts of a row’s cells, which its keys reach one by one', () => {
    const wrapper = controls()
    expect(together('[data-case="row"]'), 'the title’s cell and the holder’s').toEqual([])
    expect(anchorOf('[data-case="row"]'), 'the row lays its title').toBe('title')
    expect(anchorOf('[data-case="holder-cell"]'), 'the holder’s cell its holder').toBe('holder')
    wrapper.unmount()
  })

  it('joins them by what the control shows between them, else by a space', () => {
    const wrapper = links()
    expect(
      shownBetween(at('[data-case="goal"]'), at('[data-case="title"]')),
      'the link’s mark',
    ).toBe(' › ')
    expect(
      shownBetween(at('[data-case="middle"]'), at('[data-case="tail"]')),
      'words kept for a reader alone are not shown',
    ).toBe(' ')
    expect(
      shownBetween(at('[data-case="name"]'), at('[data-case="path"]')),
      'nothing between',
    ).toBe(' ')
    expect(
      shownBetween(at('[data-case="title"]'), at('[data-case="lead"]')),
      'no one control holds both',
    ).toBe(' ')
    wrapper.unmount()
  })

  it('ends the line between two that stand one under the other with nothing between', () => {
    const wrapper = links()
    const [name, path] = [at('[data-case="name"]'), at('[data-case="path"]')]
    vi.spyOn(name, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 80, 20))
    const under = vi.spyOn(path, 'getBoundingClientRect')
    under.mockReturnValue(new DOMRect(0, 20, 80, 16))
    expect(shownBetween(name, path)).toBe(LINE_END)
    under.mockReturnValue(new DOMRect(90, 2, 80, 16))
    expect(shownBetween(name, path), 'beside it').toBe(' ')
    wrapper.unmount()
  })
})

const detailsOf = (selector: string) =>
  focusDetailsOf(at(selector))?.texts.map((text) => text.dataset.case) ?? []

/**
 * Controls that hold details and names: a tile with a detail on words, a trend's detail, a cut
 * note and a mark's name; a press of cut words alone; a press with its own hint; a row with a
 * press inside it; a tree's row of two cells; a field naming a highlighted row.
 */
function detailed() {
  const { wrapper } = host(
    `<div>
    <button data-case="tile"><span data-case="lead" v-tooltip.detail="{ text: 'Ran for an hour', words }">{{ words }}</span><span data-case="trend" role="img" aria-label="Rising" v-tooltip.detail="'Rising for three weeks'"></span><span data-case="note" v-tooltip.clipped="holder">{{ holder }}</span><span data-case="mark" v-tooltip.name="'High priority'">!</span></button>
    <button data-case="cut-only"><span data-case="cut-title" v-tooltip.clipped="words">{{ words }}</span></button>
    <button data-case="own" v-tooltip.detail="'Goes home'"><span data-case="own-inner" v-tooltip.detail="'Inner'">in</span></button>
    <div role="row" data-case="holds" tabindex="0"><span data-case="row-own" v-tooltip.detail="'Row detail'">r</span><button data-case="inner"><span data-case="inner-detail" v-tooltip.detail="'Inner detail'">i</span></button></div>
    <table role="treegrid"><tbody><tr data-case="row" tabindex="0">
      <td data-case="title-cell" tabindex="-1"><span data-case="row-title" v-tooltip.clipped="words">{{ words }}</span><span data-case="spend" v-tooltip.detail="'Nothing spent yet'">—</span></td>
      <td data-case="holder-cell" tabindex="-1"><span data-case="holder" v-tooltip.detail="'Holds it since noon'">h</span></td>
    </tr></tbody></table>
    <input data-case="field" role="combobox" aria-activedescendant="choice" />
    <div role="listbox"><div role="option" id="choice"><span data-case="choice-title" v-tooltip.clipped="words">{{ words }}</span><span data-case="choice-detail" v-tooltip.detail="'Every label at once'">all</span></div></div>
  </div>`,
    { holder, words },
  )
  for (const element of document.querySelectorAll<HTMLElement>('[data-tooltip]'))
    overflowing(element)
  return wrapper
}

describe('focus on a control shows every detail it holds, in reading order (`focusDetailsOf`)', () => {
  beforeEach(() => {
    layOutLines()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names every detail and name a control holds, and none of its cut words', () => {
    const wrapper = detailed()
    expect(detailsOf('[data-case="tile"]')).toEqual(['lead', 'trend', 'mark'])
    const { control } = focusDetailsOf(at('[data-case="tile"]')) ?? {}
    expect(control instanceof HTMLElement && control.dataset.case, 'stands on it').toBe('tile')
    expect(anchorOf('[data-case="tile"]'), 'the line: its first cut words').toBe('lead')
    for (const text of ['lead', 'note']) at(`[data-case="${text}"]`).dataset.textWidth = '90'
    expect(detailsOf('[data-case="tile"]'), 'its words whole: the same details').toEqual([
      'lead',
      'trend',
      'mark',
    ])
    expect(anchorOf('[data-case="tile"]'), 'nothing cut: held by its first detail').toBe('lead')
    expect(cutTogetherOf(at('[data-case="tile"]')), 'nothing laid over the texts').toEqual([])
    wrapper.unmount()
  })

  it('names none for cut words alone, or for a control with a hint of its own', () => {
    const wrapper = detailed()
    expect(focusDetailsOf(at('[data-case="cut-only"]')), 'cut words alone').toBeNull()
    expect(anchorOf('[data-case="cut-only"]'), 'which show as before').toBe('cut-title')
    expect(focusDetailsOf(at('[data-case="own"]')), 'its own hint').toBeNull()
    expect(anchorOf('[data-case="own"]')).toBe('own')
    wrapper.unmount()
  })

  it('keeps a press inside a control to itself, and a row’s details to the cell it shows', () => {
    const wrapper = detailed()
    expect(detailsOf('[data-case="holds"]'), 'the row, not the press inside it').toEqual([
      'row-own',
    ])
    expect(detailsOf('[data-case="inner"]')).toEqual(['inner-detail'])
    expect(detailsOf('[data-case="row"]'), 'the row: the cell of its cut title').toEqual(['spend'])
    expect(detailsOf('[data-case="holder-cell"]'), 'a cell its own').toEqual(['holder'])
    at('[data-case="row-title"]').dataset.textWidth = '90'
    expect(detailsOf('[data-case="row"]'), 'nothing cut: the cell of its first detail').toEqual([
      'spend',
    ])
    wrapper.unmount()
  })

  it('names the details of the row a field names as highlighted', () => {
    const wrapper = detailed()
    expect(detailsOf('[data-case="field"]')).toEqual(['choice-detail'])
    expect(anchorOf('[data-case="field"]'), 'under the row’s cut title').toBe('choice-title')
    at('[data-case="choice-title"]').dataset.textWidth = '90'
    expect(anchorOf('[data-case="field"]'), 'the title whole: its detail').toBe('choice-detail')
    wrapper.unmount()
  })
})
