import { flushPromises } from '@vue/test-utils'
import { onTestFinished } from 'vitest'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { deferred } from '../fixtures/workItem.ts'

/** Release a question even when an assertion fails before its reply is delivered. */
export function heldAnswer() {
  const write = deferred<InputRequestEntry>()
  function reply() {
    onTestFinished(async () => {
      write.reject(new Error('The reply never arrived'))
      await flushPromises()
    })
    return write.promise
  }
  return { reply, resolve: write.resolve }
}

export function pendingAnswer() {
  return heldAnswer().reply()
}
