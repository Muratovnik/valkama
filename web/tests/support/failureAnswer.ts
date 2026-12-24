import type { mount } from '@vue/test-utils'

/** The service's own answer a refused place keeps closed under its sentence (`FailureAnswer`). */
export const answerIn = (host: Pick<ReturnType<typeof mount>, 'get'>) =>
  host.get('[data-part="failure-answer"] [lang="en"]').text()
