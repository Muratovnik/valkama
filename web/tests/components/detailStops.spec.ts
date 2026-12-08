/**
 * A text that is no control and whose detail says what the screen does not (`cutTextStops`): a
 * stop of the keyboard's walk always, not only while it is cut; and texts that repeat, a row each,
 * one stop for the list that declares itself a walk (`data-hint-walk`), walked with the arrows.
 */
import { effectScope } from 'vue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCutTextStops } from '@/shared/ui/cutTextStops.ts'

import { host, layOutLines, overflowing } from '../support/cutText.ts'

const tab = () =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
const press = (on: Element = document.body) =>
  on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
/** A key on the element focus stands on, as the browser sends it. */
const key = (name: string) =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
  )
const caseOf = (element: Element | null) => (element as HTMLElement | null)?.dataset.case
/** The cases Tab lands on, and those only the arrows reach. */
const tabbed = () =>
  [...document.querySelectorAll<HTMLElement>('[data-case]')]
    .filter((element) => element.getAttribute('tabindex') === '0')
    .map((element) => caseOf(element))
const walkedOnly = () =>
  [...document.querySelectorAll<HTMLElement>('[data-case]')]
    .filter((element) => element.getAttribute('tabindex') === '-1')
    .map((element) => caseOf(element))
const at = (name: string) => document.querySelector<HTMLElement>(`[data-case="${name}"]`)

let rule = effectScope()
beforeEach(() => {
  rule = effectScope()
  layOutLines()
  rule.run(useCutTextStops)
})
afterEach(() => {
  rule.stop()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('a detail on a text that is no control', () => {
  it('is a stop from a Tab whether its words are cut or whole, and none in a control', () => {
    host(`<div>
      <p data-case="detail" v-tooltip.detail="'Read 14:02:31, again every minute'">2 min ago</p>
      <p data-case="detail-words" v-tooltip.detail="{ text: 'No project', words: 'Main' }">Main</p>
      <span data-case="held" v-tooltip.detail="{ text: 'Whole id', clipped: true }">abc</span>
      <button><span data-case="in-button" v-tooltip.detail="'Whole id'">abc</span></button>
      <span data-case="holds-link" v-tooltip.detail="'Whole id'"><a href="#a">abc</a></span>
      <div aria-hidden="true"><span data-case="hidden" v-tooltip.detail="'Whole id'">abc</span></div>
      <table><tbody><tr><td data-case="in-row" v-tooltip.detail="'Whole id'">abc</td></tr></tbody></table>
      <span data-case="clipped-whole" v-tooltip.clipped="'abc'">abc</span>
    </div>`)
    expect(tabbed(), 'none before the keyboard walks').toEqual([])
    tab()
    // A detail held back until its element is cut is cut words, and those stand whole here.
    expect(tabbed()).toEqual(['detail', 'detail-words'])
    press()
    expect(tabbed(), 'a press ends the walk and takes them away').toEqual([])
  })

  it('is a stop beside a cut text, which stays one only while it is cut', () => {
    host(
      `<div>
      <span data-case="cut" v-tooltip.clipped="words">{{ words }}</span>
      <time data-case="date" v-tooltip.detail="'25 November 2026, 14:02'">14:02</time>
    </div>`,
      { words: 'Rover telemetry and ground station planning' },
    )
    overflowing(at('cut') as HTMLElement)
    tab()
    expect(tabbed()).toEqual(['cut', 'date'])
    ;(at('cut') as HTMLElement).dataset.textWidth = '90'
    tab()
    expect(tabbed(), 'whole, the cut text is none; the detail stays').toEqual(['date'])
  })
})

describe('texts that repeat, in a walk (`data-hint-walk`)', () => {
  const rows = `<div>
    <button data-case="before">Before</button>
    <ul data-hint-walk>
      <li><span data-case="a-name" v-tooltip.detail="'Agent a, whole id'">a</span>
        <time data-case="a-start" v-tooltip.detail="'Started 25 November, 14:02'">14:02</time></li>
      <li><span data-case="b-name" v-tooltip.detail="'Agent b, whole id'">b</span>
        <span data-hint-walk><span data-case="b-spent" v-tooltip.detail="'Counted anew'">3 M</span></span>
        <a href="#b">Open</a></li>
      <li><span data-case="c-plain">c</span></li>
    </ul>
    <table data-hint-walk><tbody>
      <tr><td data-case="row-1" v-tooltip.detail="'Session one, whole'">one</td></tr>
      <tr><td data-case="row-2" v-tooltip.detail="'Session two, whole'">two</td></tr>
    </tbody></table>
  </div>`

  it('is one stop a walk, a walk inside a walk a part of it, and a table row a walk holds', () => {
    host(rows)
    tab()
    expect(tabbed()).toEqual(['a-name', 'row-1'])
    expect(walkedOnly()).toEqual(['a-start', 'b-name', 'b-spent', 'row-2'])
  })

  it('walks with the arrows, Home and End, stopping at its ends', () => {
    host(rows)
    tab()
    at('a-name')?.focus()
    key('ArrowDown')
    expect(caseOf(document.activeElement)).toBe('a-start')
    key('ArrowRight')
    expect(caseOf(document.activeElement), '→ walks as ↓ does').toBe('b-name')
    key('End')
    expect(caseOf(document.activeElement)).toBe('b-spent')
    key('ArrowDown')
    expect(caseOf(document.activeElement), 'held at the last').toBe('b-spent')
    key('Home')
    expect(caseOf(document.activeElement)).toBe('a-name')
    key('ArrowUp')
    expect(caseOf(document.activeElement), 'held at the first').toBe('a-name')
    key('ArrowLeft')
    expect(caseOf(document.activeElement)).toBe('a-name')
  })

  it('takes Tab back to the text last walked to, after focus left it and after a press', () => {
    host(rows)
    tab()
    at('a-name')?.focus()
    key('ArrowDown')
    key('ArrowDown')
    expect(caseOf(document.activeElement)).toBe('b-name')
    at('before')?.focus()
    tab()
    expect(tabbed()).toEqual(['b-name', 'row-1'])
    press()
    tab()
    expect(tabbed(), 'a press ended the walk, not what it walked to').toEqual(['b-name', 'row-1'])
  })

  it('leaves a key with a modifier, and a key on what is not one of its texts, to the page', () => {
    host(rows)
    tab()
    at('a-name')?.focus()
    const shifted = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    at('a-name')?.dispatchEvent(shifted)
    expect(shifted.defaultPrevented).toBe(false)
    expect(caseOf(document.activeElement)).toBe('a-name')
    at('before')?.focus()
    const onButton = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    })
    at('before')?.dispatchEvent(onButton)
    expect(onButton.defaultPrevented).toBe(false)
  })

  it('drops a text whose hint went, and lands on the first that is still one', async () => {
    const { values } = host(
      `<ul data-hint-walk>
        <li><span data-case="first" v-tooltip.detail="first">a</span></li>
        <li><span data-case="second" v-tooltip.detail="'Whole b'">b</span></li>
      </ul>`,
      { first: 'Whole a' },
    )
    tab()
    expect(tabbed()).toEqual(['first'])
    values.first.value = ''
    await Promise.resolve()
    tab()
    expect(tabbed()).toEqual(['second'])
    expect(at('first')?.hasAttribute('tabindex')).toBe(false)
  })
})
