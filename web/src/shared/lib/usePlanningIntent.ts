import { onScopeDispose, shallowReactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import { UUID } from '@/shared/api/platformApiGuards.ts'
import { explicitlyRefused } from '@/shared/lib/useDialogWrite.ts'

type Status = 'changed' | 'check' | 'missing' | 'unavailable'

function afterFailure(error: unknown, check: boolean): Status | undefined {
  const code = planningRefusal(error)?.code
  if (code === 'intent_changed') return 'changed'
  if (check) return code === 'intent_missing' ? 'missing' : 'unavailable'
  return explicitlyRefused(error) ? undefined : 'check'
}

/**
 * A missing response keeps the original submission. Checking it sends no new
 * work. Only a confirmed absence offers a retry, using the same id even if
 * the original reaches the server after the check. A new draft gets a new id.
 *
 * A card can hold several reply drafts. Each keeps its own submission until
 * acknowledged or explicitly set aside, independent of the open thread.
 */
export function usePlanningIntent<Input extends object, Answer>(
  identity: () => string,
  send: (input: Input, check?: 'check') => Promise<Answer>,
) {
  const { t } = useI18n()
  type Attempt = { id: string; input?: Input; status?: Status }
  const attempts = shallowReactive(new Map<string, Attempt>())
  let generation = 0
  function clear() {
    generation++
    attempts.clear()
  }
  watch(identity, clear, { flush: 'sync' })
  onScopeDispose(clear)

  function restore(key: string, token: string) {
    if (UUID.test(token) && token[14] === '4') attempts.set(key, { id: token, status: 'check' })
  }
  const token = (key: string) => attempts.get(key)?.id

  function status(key = '') {
    return attempts.get(key)?.status
  }
  function message(key = '') {
    const current = status(key)
    return current ? t(`workItem.intent.${current}`) : ''
  }
  function label(key = '') {
    if (!status(key)) return ''
    return t(status(key) === 'missing' ? 'workItem.intent.retry' : 'workItem.intent.lookup')
  }
  function checking(key = '') {
    return status(key) === 'check' || status(key) === 'unavailable'
  }

  async function submit(body: Input, key = '') {
    const original = attempts.get(key)
    if (original?.status === 'changed') throw new Error(message(key))
    const id = original?.id ?? crypto.randomUUID()
    const input = original?.input ?? { ...body, intent_id: id }
    const here = generation
    const check = checking(key)
    // A tab may reload before even the first response has arrived.
    attempts.set(key, { id, input, status: original?.status })
    try {
      const result = check ? await send(input, 'check') : await send(input)
      if (here === generation) attempts.delete(key)
      return result
    } catch (error) {
      if (here === generation) {
        const next = afterFailure(error, check)
        if (next) attempts.set(key, { id, input, status: next })
        else attempts.delete(key)
      }
      throw error
    }
  }

  return {
    checking,
    clear,
    edit: (key = '') => attempts.delete(key),
    label,
    message,
    restore,
    status,
    submit,
    token,
  }
}
