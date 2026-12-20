/**
 * The shell's way to a place a surface over the module asks for: the route is written and the
 * finder and «Needs my answer» give way to it, as they do to a task opened from either.
 */
import { defineComponent, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { useGlobalWorkActions } from '@/app/composables/useGlobalWorkActions.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const spaceRef = { data_scope_id: '22222222-2222-4222-8222-222222222222', space_key: 'ALPHA' }
/** No module on show opens a card over its page. */
const noCardInPlace = () => null
/** The host draws nothing: it is there to run the composable. */
const drawNothing = () => null

function shell(shown = () => true) {
  const writeRoute = vi.fn<(route: PlatformRoute) => void>()
  let actions: ReturnType<typeof useGlobalWorkActions> | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        actions = useGlobalWorkActions(writeRoute, ref(0), ref(false), {
          inPlace: noCardInPlace,
          canFind: shown,
        })
        return drawNothing
      },
    }),
  )
  if (!actions) throw new Error('the composable did not run')
  return { actions, writeRoute, wrapper }
}

const press = (composing = false, consumed = false) => {
  const key = new KeyboardEvent('keydown', {
    code: 'KeyK',
    ctrlKey: true,
    isComposing: composing,
    cancelable: true,
  })
  if (consumed) key.preventDefault()
  window.dispatchEvent(key)
  return key.defaultPrevented
}

describe('the finder shortcut', () => {
  it('leaves the combination alone without a finder or when another control owns it', () => {
    const shown = ref(false)
    const { actions, wrapper } = shell(() => shown.value)
    try {
      expect(press()).toBe(false)
      shown.value = true
      expect(press(true)).toBe(false)
      press(false, true)
      expect(actions.finderOpen.value).toBe(false)
      expect(press()).toBe(true)
      expect(actions.finderOpen.value).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })
})

describe('opening questions while reading a conversation', () => {
  const portfolio = {
    space: spaceRef,
    project: null,
    kinds: [],
    labels: [],
    ownQuestionsOnly: true,
  }
  it.each([
    ['the global inbox', null],
    ['another space', { ...portfolio, space: { ...spaceRef, space_key: 'BETA' } }],
    ['a filtered board', { ...portfolio, ownQuestionsOnly: false, labels: ['review'] }],
  ] as const)('opens %s instead of resuming the previous queue', (_, requested) => {
    const { actions, wrapper } = shell()
    try {
      actions.openRequests(portfolio)
      actions.requestsReader.value = 'conversation'
      expect(actions.requestsVisible.value).toBe(false)
      actions.openRequests(requested)
      expect(actions.requestsVisible.value).toBe(true)
      expect(actions.requestsScope.value).toEqual(requested)
    } finally {
      wrapper.unmount()
    }
  })
})

describe('a place asked for over the module', () => {
  it('is written, and the questions and the finder close for it', () => {
    const { actions, writeRoute, wrapper } = shell()
    actions.requestsOpen.value = true
    actions.finderOpen.value = true
    const board: PlatformRoute = {
      module_id: 'planning',
      scope: { kind: 'space', space_ref: spaceRef },
      state: { triage: true },
    }

    actions.openRoute(board)

    expect(writeRoute.mock.calls).toEqual([[board]])
    expect([actions.requestsOpen.value, actions.finderOpen.value]).toEqual([false, false])
    wrapper.unmount()
  })

  it('is where a task opened from the questions goes too, on its board', () => {
    const { actions, writeRoute, wrapper } = shell()
    actions.requestsOpen.value = true

    actions.openTarget({ space_ref: spaceRef, reference: 'ALPHA-3', writable: true })

    expect(writeRoute.mock.calls).toHaveLength(1)
    expect(writeRoute.mock.calls[0]?.[0]).toMatchObject({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: spaceRef },
    })
    expect(actions.requestsOpen.value).toBe(false)
    wrapper.unmount()
  })
})
