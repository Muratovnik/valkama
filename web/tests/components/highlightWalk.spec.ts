/**
 * Whose a list's highlight is (`walkHighlight`): a key that moves it walks the rows only for the
 * highlight the list puts in that key's task; one the page puts later, after Ctrl+K reopened the
 * task finder or Tab reached its field, is the page's, as is one after words typed or the pointer.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { walkHighlight } from '@/shared/ui/highlightWalk.ts'

const nextTask = () =>
  new Promise<void>((done) => {
    setTimeout(done)
  })

/** A field that names its highlighted row, followed until the test ends. */
function followed() {
  const field = document.createElement('input')
  document.body.append(field)
  const listening = new AbortController()
  const moves: boolean[] = []
  const walk = walkHighlight(listening.signal, () => moves.push(walk.walked()))
  walk.follow(field)
  const press = (key: string, init: KeyboardEventInit = {}) =>
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, ...init }))
  const highlight = (row: string) => field.setAttribute('aria-activedescendant', row)
  return { field, highlight, listening, moves, press, walk }
}

let listening: AbortController | null = null

afterEach(() => {
  listening?.abort()
  document.body.innerHTML = ''
})

describe('a key that moves a list’s highlight walks its rows (`walkHighlight`)', () => {
  it('takes the highlight the list puts in a moving key’s task for the key’s move', async () => {
    const walked = followed()
    listening = walked.listening
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']) {
      walked.press(key)
      walked.highlight(key)
      await nextTask()
    }
    expect(walked.moves, 'each a key’s move').toEqual([true, true, true, true, true, true])
    expect(walked.walk.walked(), 'until the reader does anything else').toBe(true)
    walked.press('Shift')
    expect(walked.walk.walked(), 'a key held with another is no act').toBe(true)
  })

  it('takes a highlight the page puts after any other key, or later, for the page’s', async () => {
    const walked = followed()
    listening = walked.listening
    // Ctrl+K opens the finder again, and its rows arrive in a later task.
    walked.press('Control')
    walked.press('k', { ctrlKey: true })
    await nextTask()
    walked.highlight('first')
    await nextTask()
    // Tab reaches the field, whose rows the page highlights at once.
    walked.press('Tab')
    walked.highlight('second')
    await nextTask()
    // A moving key the list did not answer at once: the later highlight is the page's.
    walked.press('ArrowDown')
    await nextTask()
    walked.highlight('third')
    await nextTask()
    expect(walked.moves).toEqual([false, false, false])
    expect(walked.walk.walked()).toBe(false)
  })

  it('ends a key’s walk at words typed and at the pointer', async () => {
    const walked = followed()
    listening = walked.listening
    walked.press('ArrowDown')
    walked.highlight('first')
    await nextTask()
    expect(walked.walk.walked()).toBe(true)
    walked.field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(walked.walk.walked(), 'words typed').toBe(false)
    walked.press('ArrowDown')
    walked.highlight('second')
    await nextTask()
    walked.field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(walked.walk.walked(), 'a press of the pointer').toBe(false)
  })
})
