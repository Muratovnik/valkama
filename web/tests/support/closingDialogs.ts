/**
 * A closing window mounted without its frame, and a refusal as the planning client throws it: what
 * the specs of the windows a card closes work or puts it off in share.
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { vi } from 'vitest'

import { request } from '@/shared/api/planningApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { withSecurityBootstrap } from './request.ts'

export const dialogStub = {
  props: ['closeLabel', 'error', 'note', 'open', 'title', 'writing'],
  emits: ['submit', 'close'],
  template:
    '<form v-if="open" @submit.prevent="$emit(\'submit\')"><h2>{{ title }}</h2><slot/><small data-part="note">{{ note }}</small><p role="alert">{{ error?.text ?? error }}</p><small data-part="failure-answer">{{ error?.answer }}</small><slot name="footer" :leave="() => $emit(\'close\')"/></form>',
}
const i18n = (locale = 'en') =>
  createI18n({ legacy: false, locale, messages, pluralRules, missingWarn: false })
export const mountOf = <T>(component: T, props: Record<string, unknown>, locale = 'en') =>
  mount(component as never, {
    props: { open: true, ...props } as never,
    global: { plugins: [i18n(locale)], stubs: { DialogFrame: dialogStub } },
  })
export const press = (wrapper: ReturnType<typeof mountOf>) => wrapper.get('form').trigger('submit')
export const submitButton = (wrapper: ReturnType<typeof mountOf>) =>
  wrapper.get('button[type="submit"]')

/** A refusal as the planning boundary throws it: the server's envelope, read by its client. */
export async function refused(message: string): Promise<unknown> {
  const envelope = { error: { code: 'workflow_guard', message } }
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(async () => new Response(JSON.stringify(envelope), { status: 409 })),
  )
  try {
    await request('/api/planning/work-item/apply', { method: 'POST' })
  } catch (error) {
    return error
  } finally {
    vi.unstubAllGlobals()
  }
  throw new Error('the double was not refused')
}
