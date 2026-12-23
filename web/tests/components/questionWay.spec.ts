import { reactive, ref } from 'vue'

import { expect, it } from 'vitest'

import { useQuestionWay } from '@/features/input-requests/composables/useQuestionWay.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { requestEntry } from '../support/inputRequests.ts'

it('keeps an answered question in its place on the way until another is on show', () => {
  const first = requestEntry()
  const second = requestEntry()
  second.request.request_id = '22222222-2222-4222-8222-222222222223'
  const last = requestEntry()
  last.request.request_id = '22222222-2222-4222-8222-222222222224'
  const waiting = new Set([first, second, last].map((entry) => requestIdentity(entry)))
  const props = reactive({
    chosen: second as InputRequestEntry | undefined,
    waiting,
  })
  const way = useQuestionWay(ref([first, second, last]), props)
  expect([way.at.value, way.queue.value.length]).toEqual([1, 3])
  expect(way.after(last)).toEqual(first)

  props.waiting.delete(requestIdentity(second))
  expect([way.at.value, way.queue.value]).toEqual([1, [first, second, last]])
  expect(way.after(second)).toEqual(last)
  props.chosen = last
  expect([way.at.value, way.queue.value]).toEqual([1, [first, last]])

  // Off show, an answered one is off the way too.
  props.waiting.delete(requestIdentity(first))
  props.chosen = undefined
  expect([way.at.value, way.queue.value]).toEqual([-1, [last]])
  expect(way.after(last)).toBeUndefined()
})
