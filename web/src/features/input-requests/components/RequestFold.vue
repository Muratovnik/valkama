<script setup lang="ts">
/**
 * A question no longer waiting: what was asked, and under it how that ended. An answer
 * stands as a reply with the author, time and a way to read the other options.
 * A question declined or closed says so on one quiet line.
 *
 * Only that first line of the reply is a status, and it describes the question focus comes
 * to (`outcomeId`). Everything under it is there to be read on, and a live region around
 * twelve options would read all of them out each time an answer arrived.
 *
 * A question an agent proposed an answer to says first how it was decided (`data-request-decision`):
 * approved, or decided otherwise with what the agent had proposed under it. That line names the
 * answer, so the answer's own field is not said again.
 *
 * A question answered row by row reads as a summary instead (`RequestSummary`): how its points
 * were decided, with every row behind a press on a review that would run to a screen and more.
 *
 * Words still in the form when the question closed some other way are the only copy of
 * what was written. They stay in view (`RequestUnsent`), and never join the reply.
 *
 * A question its task's closing took away says so with the task's number: nobody waits on it
 * any longer, and «closed» alone did not say why.
 *
 * An answer given here that the server recorded and did not carry out (`warned`), such as one
 * to a review question that no longer applies to its task, says under who answered that it
 * changed nothing, marked by the warning's glyph (`data-answer-warning`, at `warningId`). The
 * card is described by it as well, so focus coming to the question says it; the server's own
 * words are English, so the line says it in the reader's language with the task's number.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestFieldAnswer from '@/features/input-requests/components/RequestFieldAnswer.vue'
import RequestHistory from '@/features/input-requests/components/RequestHistory.vue'
import RequestSummary from '@/features/input-requests/components/RequestSummary.vue'
import RequestUnsent from '@/features/input-requests/components/RequestUnsent.vue'
import { useAnswerWords } from '@/features/input-requests/composables/useAnswerWords.ts'
import { decisionOf, withoutDecision } from '@/features/input-requests/utils/answerDecision.ts'
import { isStructured } from '@/features/input-requests/utils/reviewForm.ts'
import { spokenRequest } from '@/features/input-requests/utils/spokenFields.ts'

import ReviewNoteBundle from '@/entities/work-item/components/ReviewNoteBundle.vue'
import { readNotes } from '@/entities/work-item/utils/reviewNotes.ts'

import { endedByClose } from '@/shared/api/inputRequestModel.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { actorName } from '@/shared/lib/actor.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { titleRuns } from '@/shared/lib/titleRuns.ts'
import { unbroken } from '@/shared/lib/unbroken.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import MetaLine from '@/shared/ui/MetaLine.vue'
import RichText from '@/shared/ui/RichText.vue'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    /** The id of the line that says how the question ended, which describes the question. */
    outcomeId: string
    request: InputRequestEntry['request']
    /** What was still being written when the question closed. */
    unsent: string
    /** What was chosen and not sent when it closed, a line per field. */
    unsentChosen: readonly string[]
    /** The replaced answers stand open, for a reader who may be looking for one of them. */
    historyOpen?: boolean
    standalone?: boolean
    target?: PlanningTarget
    /** The answer given here was recorded and carried nothing out. */
    warned?: boolean
    /** The id of the line that says so, which describes the question too. */
    warningId?: string
    warnings?: string[]
  }>(),
  { warned: false, warningId: undefined },
)
const { t } = useI18n()
const moment = useMoment()
const wordsOf = useAnswerWords()
const words = computed(() => wordsOf(props.request))
/** The question with the service's own field and option words in the reader's language. */
const spoken = computed(() => spokenRequest(props.request, t, words.value))
/** What was decided on an agent's proposal, said in place of the answer's own field. */
const decision = computed(() => decisionOf(props.request, words.value))
const decided = computed(() => {
  if (!decision.value) return ''
  const { deed, proposed } = decision.value
  if (!proposed) return t('requests.kinds.approved', { deed })
  return t(`requests.kinds.${props.request.by_person ? 'decidedByYou' : 'decided'}`, { deed })
})
const shown = computed(() => (decision.value ? withoutDecision(spoken.value) : spoken.value))
/** The prompt in the reader's language where the service composed it, else as written. */
const composed = useComposedText()
const prompt = computed(() => composed.prompt(props.request))
const groupTitle = computed(() => {
  const message = props.request.prompt_message
  if (message?.key !== 'group_asked') return null
  return props.standalone && props.request.title === message.values.title
    ? null
    : message.values.title
})
const answered = computed(() => props.request.status === 'answered')
const when = computed(() => {
  const at = props.request.resolved_at
  return at ? unbroken(moment(at)) : ''
})
/** The time of the answer in force, which says it replaced another once there is one. */
const answerTime = computed(() =>
  props.request.history.length ? t('requests.changedAt', { time: when.value }) : when.value,
)
/**
 * "You" is the server's word about the call that closed this, and so is "agent": a name is only
 * what it signed. With no call behind the answer, as before calls were recorded, it is a name.
 * A script that signs itself as this window does is still an agent, never «you».
 */
const { nameOf } = useSessionNames()
const answerIdentity = computed(() =>
  props.target?.writable && !props.request.by_person ? props.request.answer_session : null,
)
/** Who a record names: the conversation, where one call answered from it, else as it signed. */
function actorOf(by: string) {
  const answered = answerIdentity.value
  return (answered && !answered.agent_id && nameOf(answered.session_id)) || actorName(by)
}
const replier = computed(() => {
  const { answered_by: by, by_person: person } = props.request
  if (person) return t('requests.youAnswered')
  if (!by) return t('requests.answered')
  const signed = person === false ? 'requests.agentAnswered' : 'requests.answeredBy'
  return t(signed, { actor: actorOf(by) })
})
/** The warning's sentence, its task's number one word no line breaks at its hyphen. */
const warningRuns = computed(() =>
  titleRuns(t('requests.answerMovedNothing', { reference: props.request.reference })),
)
// Only the review service's two documented causes have a local equivalent.
function warningDetail(reason: string) {
  const intro = `this review question no longer applies: ${props.request.reference}`
  const cause = reason.replace(/, so the answer moved nothing$/u, '')
  if (cause === `${intro} is not in review`) return t('requests.reviewEnded')
  if (cause === `${intro} answers only the latest review question asked on it`)
    return t('requests.reviewSuperseded')
  return null
}
/** The causes known here in words, and the service's own for the rest. */
const warningDetails = computed((): FailureWords => {
  if (!props.warnings) return ''
  const unsaid = props.warnings.filter((reason) => warningDetail(reason) === null)
  const text = props.warnings
    .map((reason) => warningDetail(reason))
    .filter(Boolean)
    .join(' ')
  return unsaid.length ? { text, answer: unsaid.join(' ') } : text
})
const structured = computed(() => isStructured(props.request.fields))
/** One text field reads as the sentence it is, with nothing to tell it from. */
const bareText = computed(() => props.request.fields.length === 1)
const bundle = computed(() =>
  props.request.purpose === 'review' ? readNotes(props.request.note ?? '') : null,
)
const note = computed(() => bundle.value?.text ?? props.request.note ?? '')
/** Each field answered on its own, where the question is not answered row by row. */
const plainFields = computed(() => (structured.value ? [] : shown.value.fields))
const closing = computed(() => {
  const { status, answered_by: by, by_person: person } = props.request
  if (status === 'answered') return ''
  if (status === 'declined' && person) return t('requests.youDeclined')
  if (status === 'declined' && by) {
    const declined = person === false ? 'requests.agentDeclined' : 'requests.declinedBy'
    return t(declined, { actor: actorOf(by) })
  }
  const state = endedByClose(props.request)
    ? t('requests.record.withdrawn', { reference: props.request.reference })
    : t(`requests.${status}`)
  if (!by) return state
  const signed = person === false ? 'requests.agentResolved' : 'requests.resolvedBy'
  return `${state} · ${t(signed, { actor: actorOf(by) })}`
})
</script>

<template>
  <div class="request-fold">
    <CollapsibleText
      class="request-prompt"
      :reset-key="request.request_id"
      :lines="4"
    >
      <RichText :source="prompt" />
      <strong v-if="groupTitle">{{ groupTitle }}</strong>
    </CollapsibleText>
    <div
      v-if="answered"
      class="request-reply"
    >
      <MetaLine
        :id="outcomeId"
        class="request-reply-meta request-state"
        role="status"
        :when="answerTime"
        :identity="answerIdentity"
        :who="replier"
        phrase
      />
      <p
        v-if="warned"
        :id="warningId"
        class="request-reply-warning"
        data-answer-warning
      >
        <VIcon
          class="request-reply-warning-mark"
          name="alert"
          :size="16"
        />
        <span><span v-text-runs="warningRuns" /> {{ failureSentence(warningDetails) }}</span>
      </p>
      <FailureAnswer :failure="warningDetails" />
      <p
        v-if="decided"
        class="request-decision"
        data-request-decision
      >
        {{ decided }}
        <span
          v-if="decision?.proposed"
          class="request-decision-proposed"
          >{{ t('requests.kinds.proposed', { deed: decision.proposed }) }}</span
        >
      </p>
      <RequestSummary
        v-if="structured && shown.fields.length"
        :request="shown"
      />
      <RequestFieldAnswer
        v-for="field in plainFields"
        :key="field.id"
        :bare-text="bareText"
        :field="field"
        :note="request.field_notes?.[field.id]"
        :own="request.own?.[field.id]"
        :results="request.option_results?.[field.id]"
        :value="request.answers?.[field.id]"
      />
      <blockquote
        v-if="note"
        class="request-reply-note"
        :aria-label="t('requests.questionNote')"
      >
        <span class="request-reply-note-label">{{ t('requests.questionNote') }}</span>
        <RichText :source="note" />
      </blockquote>
      <ReviewNoteBundle
        v-if="bundle"
        :rows="bundle.rows"
        :target="target"
      />
      <RequestHistory
        v-if="request.history.length"
        :request="spoken"
        :opened="historyOpen"
      />
    </div>
    <p
      v-else
      :id="outcomeId"
      class="request-closed request-state"
      role="status"
    >
      {{ closing }}<template v-if="when"> · {{ when }}</template>
    </p>
    <RequestUnsent
      :unsent="unsent"
      :unsent-chosen="unsentChosen"
    />
  </div>
</template>

<style scoped>
.request-decision {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  overflow-wrap: anywhere;
}

.request-decision-proposed {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-fold {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.request-prompt {
  font: var(--font-reading);
}

/* A reply to the prompt above it, set in from it as a quote is. */
.request-reply {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding-inline-start: var(--space-set-in);
  border-inline-start: 1px solid var(--color-rule-strong);
}

/* The words in the text's ink, the glyph in the warning's, as a warning stands before a press
   elsewhere (`OpenPanel`): the glyph and its colour draw the eye, the words say why. */
.request-reply-warning {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
}

.request-reply-warning-mark {
  flex: none;
  margin-block-start: var(--space-half);
  color: var(--color-warning);
}

.request-reply-note {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  margin: 0;
  font: var(--font-reading);
}

.request-reply-note-label {
  color: var(--color-text-muted);
  font: var(--font-name);
}

.request-closed {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
