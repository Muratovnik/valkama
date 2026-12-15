import { effectScope, nextTick, ref } from 'vue'

import { expect, it, vi } from 'vitest'

import { usePlanningComposer } from '@/pages/planning/composables/usePlanningComposer.ts'

import { attachedSpaceRef, spaceRef } from '../browser/planningFixtures.ts'
import { present } from '../support/present.ts'

function create() {
  const scope = effectScope()
  const space = ref(spaceRef)
  const hidden = ref(false)
  const refresh = vi.fn(async () => {})
  const notify = vi.fn()
  const show = vi.fn()
  const form = present(
    scope.run(() =>
      usePlanningComposer({
        canOpen: () => true,
        hidden: () => hidden.value,
        space: () => space.value,
        notify,
        refresh,
        show,
      }),
    ),
    'composer',
  )
  expect(form.openComposer()).toBe(true)
  return { form, hidden, notify, refresh, scope, show, space }
}

it.each(['MAIN-899', 'SIDE-311'])('shows %s on an active board', (reference) => {
  const { form, notify, refresh, scope, show } = create()
  form.itemCreated(reference)
  expect(form.composerOpen.value).toBe(false)
  expect(show).toHaveBeenCalledWith(reference)
  expect(notify).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledTimes(reference.startsWith('MAIN') ? 1 : 0)
  scope.stop()
})

it.each(['MAIN-899', 'SIDE-311'])(
  'reports a late %s without taking over the active tab',
  async (reference) => {
    const { form, hidden, notify, refresh, scope, show } = create()
    hidden.value = true
    await nextTick()
    form.itemCreated(reference)
    expect(form.composerOpen.value).toBe(false)
    expect(show).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(reference)
    expect(refresh).not.toHaveBeenCalled()

    hidden.value = false
    await nextTick()
    expect(refresh).toHaveBeenCalledTimes(reference.startsWith('MAIN') ? 1 : 0)
    hidden.value = true
    await nextTick()
    hidden.value = false
    await nextTick()
    expect(refresh).toHaveBeenCalledTimes(reference.startsWith('MAIN') ? 1 : 0)
    scope.stop()
  },
)

it('does not refresh another store with the same space key', async () => {
  const { form, hidden, refresh, scope, space } = create()
  hidden.value = true
  await nextTick()
  form.itemCreated('MAIN-899')
  space.value = { ...spaceRef, data_scope_id: attachedSpaceRef.data_scope_id }
  hidden.value = false
  await nextTick()
  expect(refresh).not.toHaveBeenCalled()
  scope.stop()
})
