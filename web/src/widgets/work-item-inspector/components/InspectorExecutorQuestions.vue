<script setup lang="ts">
/** Questions the person sent from this card, and a draft addressed to its current executor. */
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import {
  fetchExecutorQuestions,
  InputRequestError,
  sendExecutorQuestion,
} from '@/shared/api/inputRequestApi.ts'
import type { ExecutorQuestion } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { actorName } from '@/shared/lib/actor.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  item: WorkItem
  refreshToken: number
  target: PlanningTarget
}>()
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()
const message = (key: string) => t(`workItem.executorQuestions.${key}`)
const recipient = computed(() => {
  const claim = props.item.claim
  const executor = claim?.executor
  if (
    !props.target.writable ||
    !props.item.open ||
    claim?.state !== 'live' ||
    !executor?.session ||
    executor.agent !== null ||
    !['headless', 'live'].includes(executor.state)
  )
    return null
  const { session } = executor
  const name = actorName(claim.holder)
  const label = name.includes(session) ? name : [name, session].filter(Boolean).join(' · ')
  return { session, label }
})

const to = ref<typeof recipient.value>(null)
const draft = ref('')
useDraftSource('executorQuestion', () => Boolean(draft.value.trim()))
const input = ref<InstanceType<typeof VTextInput> | null>(null)
const sendBusy = ref(false)
const attempt = ref<ExecutorQuestion | null>(null)
const sendError = ref('')
const unavailableAt = ref<string | null>(null)
const accepted = ref(false)
const changed = computed(() => to.value?.session !== recipient.value?.session)
const replacement = computed(() => (changed.value && !attempt.value ? recipient.value : null))
const lastSeen = computed(() => props.item.claim?.last_seen ?? null)
const unavailable = computed(
  () => sendError.value === 'unavailable' && unavailableAt.value === lastSeen.value,
)
const blocked = computed(() => changed.value || unavailable.value)
const refusal = computed(() => {
  if (replacement.value) return 'changed'
  if (changed.value && !attempt.value) return 'unavailable'
  return unavailable.value || sendError.value !== 'unavailable' ? sendError.value : ''
})
const canReview = computed(() => ['refused', 'unavailable'].includes(refusal.value))

const entries = ref<InputRequestEntry[]>([])
const ask = ref<InstanceType<typeof VButton> | null>(null)
const historyOpen = ref(false)
const hasHistory = computed(() => Boolean(entries.value.length || attempt.value || sendBusy.value))
const nextOffset = ref<number | null>(null)
const readBusy = ref(false)
const readError = ref(false)
let reader: AbortController | undefined
let activeSend: { requestId: string } | undefined

async function read(offset = 0) {
  reader?.abort()
  const current = new AbortController()
  reader = current
  readBusy.value = true
  readError.value = false
  try {
    const page = await fetchExecutorQuestions(props.target, offset, current.signal)
    if (current.signal.aborted) return
    if (!offset && !page.items.length && entries.value.length) {
      readError.value = true
      return
    }
    const previous = offset ? entries.value : []
    const known = new Set(previous.map(({ request }) => request.request_id))
    entries.value = [
      ...previous,
      ...page.items.filter(({ request }) => !known.has(request.request_id)),
    ]
    nextOffset.value = page.next_offset
    const requestId = activeSend?.requestId ?? attempt.value?.request_id
    if (requestId && entries.value.some(({ request }) => request.request_id === requestId)) sent()
  } catch {
    if (!current.signal.aborted) readError.value = true
  } finally {
    if (reader === current) readBusy.value = false
  }
}

watch(
  () => props.refreshToken,
  () => void read(),
  { immediate: true },
)
onScopeDispose(() => {
  reader?.abort()
  activeSend = undefined
})

function toggleHistory() {
  historyOpen.value = !historyOpen.value
  if (historyOpen.value) void read()
  else reader?.abort()
}

async function compose() {
  to.value = recipient.value
  sendError.value = ''
  accepted.value = false
  await nextTick()
  const control = input.value?.control()
  if (control) placeFocus(control)
}

function closeDraft() {
  draft.value = ''
  to.value = null
  attempt.value = null
  sendError.value = ''
  void nextTick(() => {
    const button = ask.value?.$el as HTMLElement | undefined
    if (button && focusOnNothing()) placeFocus(button)
  })
}

function sent() {
  // History may confirm the question while its write is still in flight.
  activeSend = undefined
  sendBusy.value = false
  closeDraft()
  accepted.value = true
}

function definitiveRefusal(error: unknown, retrying: boolean): error is InputRequestError {
  // On a retry, only a refusal made after the server checked the request ID can
  // settle the previous send. Authentication and routing fail before that check.
  return (
    error instanceof InputRequestError &&
    ((error.status === 409 && ['revision_conflict', 'workflow_guard'].includes(error.code)) ||
      (!retrying && error.status === 400 && error.code === 'invalid_request'))
  )
}

async function send() {
  if (sendBusy.value || !to.value || !props.target.writable) return
  const prompt = draft.value.trim()
  if (!attempt.value && (blocked.value || !ready.value)) return
  const body = attempt.value ?? {
    id: props.item.work_item_id,
    session: to.value.session,
    expected_revision: props.item.revision,
    request_id: crypto.randomUUID(),
    prompt,
  }
  const retrying = attempt.value !== null
  const sending = { requestId: body.request_id }
  const seen = lastSeen.value
  activeSend = sending
  sendBusy.value = true
  sendError.value = ''
  try {
    const entry = await sendExecutorQuestion(props.target, body)
    if (activeSend !== sending) return
    entries.value = [
      entry,
      ...entries.value.filter(({ request }) => request.request_id !== body.request_id),
    ]
    historyOpen.value = true
    sent()
    void read()
  } catch (error) {
    if (activeSend !== sending) return
    if (definitiveRefusal(error, retrying)) {
      attempt.value = null
      unavailableAt.value = seen
      sendError.value = error.reason === 'executor_unavailable' ? 'unavailable' : 'refused'
    } else {
      attempt.value = body
      sendError.value = 'uncertain'
    }
  } finally {
    if (activeSend === sending) {
      activeSend = undefined
      sendBusy.value = false
    }
  }
}

function status(request: InputRequestEntry['request']) {
  return message(request.expired_reason === 'session_gone' ? 'session_gone' : request.status)
}

const ready = computed(
  () => Boolean(draft.value.trim()) && !overLimit(draft.value, TEXT_LIMITS.comment),
)
const canSend = computed(
  () => !sendBusy.value && (attempt.value || (!blocked.value && ready.value)),
)
const sendLabel = computed(() => message(attempt.value ? 'retry' : 'send'))
</script>

<template>
  <section
    v-if="recipient || to || hasHistory || readError || readBusy || accepted"
    class="executor-questions"
    :aria-label="message('history')"
  >
    <div class="executor-questions-actions">
      <VButton
        v-if="recipient && !to"
        ref="ask"
        type="button"
        size="inline"
        variant="text"
        class="executor-question-action"
        @click="compose"
      >
        {{ message('ask') }}
      </VButton>
      <VButton
        v-if="hasHistory"
        type="button"
        variant="text"
        size="inline"
        class="executor-question-action"
        :aria-expanded="historyOpen"
        @click="toggleHistory"
      >
        {{ message('history') }}
      </VButton>
    </div>
    <form
      v-if="to"
      class="executor-questions-form"
      @submit.prevent="send"
    >
      <p
        v-if="!replacement"
        class="executor-questions-meta"
      >
        {{ t('workItem.executorQuestions.recipient', { name: to.label }) }}
      </p>
      <VTextInput
        ref="input"
        v-model="draft"
        :label="message('prompt')"
        :rows="3"
        :maxlength="TEXT_LIMITS.comment"
        :disabled="sendBusy || !!attempt"
      />
      <div
        v-if="refusal"
        class="executor-exchange executor-questions-meta"
        role="alert"
      >
        {{ message(refusal) }}
        <dl
          v-if="replacement"
          class="executor-exchange"
        >
          <dt class="executor-exchange-label">{{ message('draftRecipient') }}</dt>
          <dd class="executor-questions-meta">{{ to.label }}</dd>
          <dt class="executor-exchange-label">{{ message('currentExecutor') }}</dt>
          <dd class="executor-questions-meta">{{ replacement.label }}</dd>
        </dl>
      </div>
      <div class="executor-questions-actions">
        <VButton
          type="submit"
          variant="primary"
          :disabled="!canSend"
          >{{ sendLabel }}</VButton
        >
        <VButton
          v-if="replacement"
          type="button"
          :disabled="sendBusy"
          @click="compose"
          >{{ message('retarget') }}</VButton
        >
        <VButton
          v-if="canReview"
          type="button"
          @click="emit('refresh')"
          >{{ message('review') }}</VButton
        >
        <VButton
          v-if="!attempt"
          variant="ghost"
          type="button"
          :disabled="sendBusy"
          @click="closeDraft"
          >{{ message('cancel') }}</VButton
        >
      </div>
    </form>
    <p
      v-if="accepted"
      class="executor-questions-meta"
      role="status"
    >
      {{ message('accepted') }}
    </p>
    <div
      v-if="readError || (historyOpen && hasHistory)"
      class="executor-questions-actions"
    >
      <VButton
        type="button"
        variant="text"
        :disabled="readBusy || sendBusy"
        @click="read()"
        >{{ message('refresh') }}</VButton
      >
      <span
        v-if="readError"
        role="status"
        >{{ message('loadFailed') }}</span
      >
    </div>
    <WaitPlace
      form="rows"
      :waiting="readBusy && !entries.length"
      announced
    >
      <ul
        v-if="historyOpen && entries.length"
        class="executor-questions-list"
      >
        <li
          v-for="{ request } in entries"
          :key="request.request_id"
          class="executor-questions-entry"
        >
          <p class="executor-questions-meta">
            {{
              t('workItem.executorQuestions.recipient', {
                name: request.addressee,
              })
            }}
            · {{ status(request) }}
          </p>
          <dl class="executor-exchange">
            <dt class="executor-exchange-label">{{ message('prompt') }}</dt>
            <dd class="executor-questions-text"><RichText :source="request.prompt" /></dd>
            <template v-if="request.status === 'answered'">
              <dt class="executor-exchange-label">{{ message('reply') }}</dt>
              <dd class="executor-questions-text">
                <RichText :source="String(request.answers?.answer ?? '')" />
              </dd>
              <template v-if="request.note">
                <dt class="executor-exchange-label">{{ message('note') }}</dt>
                <dd class="executor-questions-text"><RichText :source="request.note" /></dd>
              </template>
            </template>
          </dl>
        </li>
      </ul>
    </WaitPlace>
    <VButton
      v-if="historyOpen && nextOffset !== null"
      type="button"
      variant="text"
      :disabled="readBusy"
      @click="read(nextOffset)"
      >{{ message('earlier') }}</VButton
    >
  </section>
</template>

<style scoped>
.executor-questions,
.executor-questions-form,
.executor-questions-list,
.executor-questions-entry {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-inline-size: 0;
}

.executor-questions-form,
.executor-questions-list {
  justify-self: stretch;
}

.executor-questions-form {
  justify-items: stretch;
}

.executor-questions-list {
  padding: 0;
  margin: 0;
  list-style: none;
}

.executor-questions-entry {
  justify-self: stretch;
  padding-block: var(--space-3);
}

.executor-exchange {
  display: grid;
  gap: var(--space-1);
  min-inline-size: 0;
  margin: 0;
}

.executor-exchange-label {
  font: var(--font-name);

  &:not(:first-child) {
    margin-block-start: var(--space-2);
  }
}

.executor-questions-entry .executor-questions-meta {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.executor-questions-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.executor-question-action {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

.executor-questions-meta,
.executor-questions-text {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
