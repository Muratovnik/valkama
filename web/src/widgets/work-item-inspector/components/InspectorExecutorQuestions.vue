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
import { holderName, sessionStart } from '@/shared/lib/actor.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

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
  return props.target.writable &&
    props.item.open &&
    claim?.state === 'live' &&
    executor?.session &&
    executor.agent === null &&
    ['headless', 'live'].includes(executor.state)
    ? { session: executor.session, label: holderName(claim.holder) }
    : null
})

const to = ref<typeof recipient.value>(null)
const draft = ref('')
useDraftSource('executorQuestion', () => Boolean(draft.value.trim()))
const input = ref<InstanceType<typeof VTextInput> | null>(null)
const sendBusy = ref(false)
const attempt = ref<ExecutorQuestion | null>(null)
const sendError = ref('')
const accepted = ref(false)
const changed = computed(() => to.value?.session !== recipient.value?.session)

const entries = ref<InputRequestEntry[]>([])
const historyOpen = ref(false)
const nextOffset = ref<number | null>(null)
const readBusy = ref(false)
const readError = ref(false)
let reader: AbortController | undefined

async function read(offset = 0) {
  reader?.abort()
  const current = new AbortController()
  reader = current
  readBusy.value = true
  readError.value = false
  try {
    const page = await fetchExecutorQuestions(props.target, offset, current.signal)
    if (current.signal.aborted) return
    const previous = offset ? entries.value : []
    const known = new Set(previous.map(({ request }) => request.request_id))
    entries.value = [
      ...previous,
      ...page.items.filter(({ request }) => !known.has(request.request_id)),
    ]
    nextOffset.value = page.next_offset
    if (
      attempt.value &&
      entries.value.some(({ request }) => request.request_id === attempt.value?.request_id)
    )
      sent()
  } catch {
    if (!current.signal.aborted) readError.value = true
  } finally {
    if (reader === current) readBusy.value = false
  }
}

watch(
  () => props.refreshToken,
  () => {
    if (historyOpen.value) void read()
  },
)
onScopeDispose(() => reader?.abort())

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
}

function sent() {
  closeDraft()
  accepted.value = true
}

async function send() {
  if (sendBusy.value || !to.value || !props.target.writable) return
  const prompt = draft.value.trim()
  if (!attempt.value && (changed.value || !prompt)) return
  const body = attempt.value ?? {
    id: props.item.work_item_id,
    session: to.value.session,
    expected_revision: props.item.revision,
    request_id: crypto.randomUUID(),
    prompt,
  }
  sendBusy.value = true
  sendError.value = ''
  try {
    const entry = await sendExecutorQuestion(props.target, body)
    entries.value = [
      entry,
      ...entries.value.filter(({ request }) => request.request_id !== body.request_id),
    ]
    historyOpen.value = true
    sent()
    void read()
  } catch (error) {
    if (error instanceof InputRequestError && error.status >= 400 && error.status < 500) {
      attempt.value = null
      sendError.value = 'refused'
    } else {
      attempt.value = body
      sendError.value = 'uncertain'
    }
  } finally {
    sendBusy.value = false
  }
}

function status(request: InputRequestEntry['request']) {
  return message(request.expired_reason === 'session_gone' ? 'session_gone' : request.status)
}

const canSend = computed(
  () => !sendBusy.value && (attempt.value || (!changed.value && draft.value.trim())),
)
const sendLabel = computed(() => message(attempt.value ? 'retry' : 'send'))
</script>

<template>
  <section
    class="executor-questions"
    :aria-label="message('history')"
  >
    <div class="executor-questions-actions">
      <VButton
        v-if="recipient && !to"
        type="button"
        variant="text"
        @click="compose"
      >
        {{ message('ask') }}
      </VButton>
      <VButton
        type="button"
        variant="text"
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
      <p class="executor-questions-meta">
        {{ t('workItem.executorQuestions.recipient', { name: to.label }) }}
      </p>
      <VTextInput
        ref="input"
        v-model="draft"
        :label="message('prompt')"
        :rows="3"
        :maxlength="8000"
        :disabled="sendBusy || !!attempt"
      />
      <p
        v-if="sendError || (changed && !attempt)"
        class="executor-questions-meta"
        role="alert"
      >
        {{ message(sendError || 'changed') }}
      </p>
      <div class="executor-questions-actions">
        <VButton
          type="submit"
          variant="primary"
          :disabled="!canSend"
          >{{ sendLabel }}</VButton
        >
        <VButton
          v-if="changed && recipient && !attempt"
          type="button"
          :disabled="sendBusy"
          @click="compose"
          >{{ message('retarget') }}</VButton
        >
        <VButton
          v-if="sendError === 'refused'"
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
      v-if="historyOpen && (entries.length || attempt || readError)"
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
    <p
      v-if="historyOpen && !readBusy && !readError && !entries.length"
      class="executor-questions-meta"
    >
      {{ message('empty') }}
    </p>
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
              name: sessionStart(request.addressee ?? ''),
            })
          }}
          · {{ status(request) }}
        </p>
        <p class="executor-questions-text">{{ request.prompt }}</p>
        <p
          v-if="request.status === 'answered'"
          class="executor-questions-text"
        >
          {{ request.answers?.answer }}
        </p>
      </li>
    </ul>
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

.executor-questions {
  margin-block-start: var(--space-3);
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
  padding-block: var(--space-2);
}

.executor-questions-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.executor-questions-meta,
.executor-questions-text {
  margin: 0;
  overflow-wrap: anywhere;
}

.executor-questions-text {
  white-space: pre-wrap;
}
</style>
