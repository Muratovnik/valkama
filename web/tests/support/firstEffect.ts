/** What the button of a question's first answer says comes of it, under the pointer. */
import type { VueWrapper } from '@vue/test-utils'

import { hintOf } from './hint.ts'

export const firstEffect = (wrapper: VueWrapper) =>
  hintOf(wrapper.get('[data-request-answers] .request-box button'))
