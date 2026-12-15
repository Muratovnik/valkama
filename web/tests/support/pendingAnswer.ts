import { flushPromises } from '@vue/test-utils'
import { onTestFinished } from 'vitest'

import { deferred } from '../fixtures/workItem.ts'

/** Leave the write out for every assertion, then release the question for the next test. */
export function pendingAnswer() {
  const write = deferred<never>()
  onTestFinished(async () => {
    write.reject(new Error('The reply never arrived'))
    await flushPromises()
  })
  return write.promise
}
