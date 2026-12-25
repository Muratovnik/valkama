/** Where an agent starts working in a space: the space's own record, beside its participation rows. */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import readModel from '../fixtures/server/planning-read-model.json'
import { answerIn } from '../support/failureAnswer.ts'
import {
  checked,
  mountTab,
  owned,
  radio,
  REFUSED,
  row,
  SPACE,
  spaceRead,
} from '../support/participationTab.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the launch place', () => {
  it('reads back the launch place when the write answer was lost', async () => {
    const { wrapper, launches, fetchMock } = mountTab({}, SPACE, {
      launch: () => {
        fetchMock.mockResolvedValueOnce(
          Response.json({
            ...spaceRead,
            planning_space: { ...readModel.planning_space, launch_place: 'item_project' },
          }),
        )
        return { status: 200, body: {} }
      },
    })
    await flushPromises()
    await radio(wrapper, 'launch', 'From the task’s project').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'launch')).toEqual(['From the task’s project'])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(launches).toHaveLength(1)
  })

  it('returns focus to Retry after a second failed launch read', async () => {
    const { wrapper, fetchMock } = mountTab({}, null)
    await flushPromises()
    const serve = fetchMock.getMockImplementation()
    if (!serve) throw new Error('Missing test server')
    fetchMock.mockImplementation((input, init) =>
      typeof input === 'string' && input.startsWith('/api/planning/space?')
        ? Promise.reject(new Error('offline'))
        : serve(input, init),
    )
    await wrapper.setProps({ space: SPACE })
    await flushPromises()
    const retry = row(wrapper, 'launch').get('button')
    const button = retry.element as HTMLElement
    button.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(row(wrapper, 'launch').get('button').element)
    await row(wrapper, 'launch').get('button').trigger('click')
    const elsewhere = radio(wrapper, 'finding', 'Person').element as HTMLElement
    elsewhere.focus()
    await flushPromises()
    expect(document.activeElement).toBe(elsewhere)
    fetchMock.mockImplementation(serve)
    const last = row(wrapper, 'launch').get('button')
    const lastButton = last.element as HTMLElement
    lastButton.focus()
    await last.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(radio(wrapper, 'launch', 'From the space').element)
  })

  it('is the space’s own record: its change writes the space, and its refusal takes back only it', async () => {
    const refusing = { now: false }
    const record = { ...readModel.planning_space, workflow: readModel.workflow }
    const { wrapper, launches } = mountTab({}, SPACE, {
      launch: () =>
        refusing.now
          ? REFUSED('launch_place must be space or item_project')
          : { status: 200, body: { ...record, launch_place: 'item_project' } },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Agent launch')
    expect(row(wrapper, 'launch').text()).toContain('Working folder')
    expect(checked(wrapper, 'launch')).toEqual(['From the space'])
    await radio(wrapper, 'launch', 'From the task’s project').trigger('click')
    await flushPromises()
    expect(launches).toEqual([{ author: 'user', space: SPACE, launch_place: 'item_project' }])
    expect(checked(wrapper, 'launch')).toEqual(['From the task’s project'])

    refusing.now = true
    await radio(wrapper, 'decision', 'Agent').trigger('click')
    await radio(wrapper, 'launch', 'From the space').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'launch')).toEqual(['From the task’s project'])
    expect(row(wrapper, 'launch').get('[role="alert"]').text()).toBe(
      'Not saved: The service refused this action',
    )
    expect(answerIn(row(wrapper, 'launch'))).toBe('launch_place must be space or item_project')
    // The participation write beside it held.
    expect(owned(wrapper, 'decision')).toBe(true)
    expect(checked(wrapper, 'decision')).toEqual(['Agent'])
    expect(row(wrapper, 'decision').find('[role="alert"]').exists()).toBe(false)
  })
})
