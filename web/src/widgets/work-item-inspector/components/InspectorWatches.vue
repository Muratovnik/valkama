<script setup lang="ts">
/**
 * The watches waiting on an item, on Overview: each its condition, then one
 * quiet line saying what it does when the condition comes, until when it waits and which session
 * set it, as every surface prints a session (`SessionStart`). Nothing stands here while none
 * waits: an ended watch is read from the history, except one whose script broke, which the record
 * carries until its time runs out, with how it broke in place of what it would have done.
 *
 * A watch that waits on a script says one thing about it (`scriptWord`): that it waits for the
 * owner's approval, which is asked with the card's questions, that the process that runs the
 * scripts has stopped, or how the last run went. What the script wrote folds under its own head,
 * named untrusted. The owner takes the approval back here; that ends every watch of the script,
 * so it stands apart from the row's own cancel and asks in words of its own.
 *
 * The owner cancels any of them. The «×» at a row's end asks first, in place under the row, since
 * a cancelled watch never fires and its setter is not woken about it; the host makes the write
 * (`cancel`), so a refusal stands in the card's band in the server's words as every write's does,
 * and the card reads the item again, which takes the row away.
 *
 * A signal's note is kept on a watch that fired, never on a waiting one, so no row shows one.
 *
 * The condition is said in the interface's words from its key and values (`useComposedText`); the
 * server's English is what an agent reads.
 *
 * Each row carries `data-watch` with its id, and its condition and its quiet lines
 * `data-watch-part`, `condition`, `detail` or `script`, by which a check measures them.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCardWrite } from '@/widgets/work-item-inspector/utils/cardWrite.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { agentIdStart } from '@/shared/lib/agentName.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem; writable: boolean }>()
const emit = defineEmits<{ cancel: [watchId: string]; revoke: [watchId: string] }>()

type Watch = NonNullable<WorkItem['watches']>[number]

const { t } = useI18n()
const saving = useCardWrite()
const composed = useComposedText()
const { nameOf } = useSessionNames()

/** The watch whose cancel, or whose script's approval, is being asked about; one at a time. */
const asking = ref('')
const about = ref<'cancel' | 'revoke'>('cancel')

const when = useMoment()

/** The one thing to know of a waiting script: what keeps it from running, else its last run. */
function scriptWord({ run: script, state }: Watch) {
  if (!script || state !== 'waiting') return null
  const word = (key: string, date: string | null = null) => ({
    text: t(`workItem.watches.script.${key}`, {
      code: script.result?.code ?? '',
      date: when(date),
    }),
    wrong: !['asked', 'never', 'waits'].includes(key),
  })
  if (script.state !== 'approved') return word('asked')
  if (script.runner_stopped)
    return script.runner_passed_at ? word('stopped', script.runner_passed_at) : word('absent')
  if (!script.result) return word('never')
  const { code, failure } = script.result
  return word(failure ?? (code === 1 ? 'waits' : 'exit'), script.ran_at)
}

const rows = computed(() =>
  (props.item.watches ?? [])
    .filter((watch) => watch.state === 'waiting' || watch.run)
    .map((watch) => {
      const waits = watch.state === 'waiting'
      const ended = watch.outcome_message ? composed.outcome(watch.outcome_message) : ''

      const by = watch.by.agent_id
        ? t('workItem.watches.byAgent', { agent: agentIdStart(watch.by.agent_id) })
        : t('workItem.watches.bySession')
      const script = scriptWord(watch)
      return {
        id: watch.watch_id,
        condition: composed.watch(watch.condition_message),
        waits,
        does: waits ? t(`workItem.watches.action.${watch.action}.${watch.wakes}`) : '',
        /** How its script broke, or what keeps it from its answer. */
        wrong: waits ? script?.wrong && script.text : ended || watch.outcome,
        script: script?.text,
        approved: waits && watch.run?.state === 'approved',
        output: watch.run?.untrusted_output ?? '',
        until: t('workItem.watches.until', { date: when(watch.expires_at) }),
        by,
        /** The subagent's whole id, which the line shortens; none for a session's own watch. */
        agent: watch.by.agent_id ?? undefined,
        /** Beside a name the words say what the session did; without one they are the link. */
        before: nameOf(watch.by.session_id ?? '') ? `${by} ` : '',
        session: watch.by.session_id ?? '',
      }
    }),
)

/** Whether the cancel of this watch is being asked, which its «×» says it has opened. */
const isAsking = (watchId: string, what: 'cancel' | 'revoke') =>
  asking.value === watchId && about.value === what

function ask(watchId: string, what: 'cancel' | 'revoke') {
  asking.value = watchId
  about.value = what
}

function cancel(watchId: string) {
  asking.value = ''
  emit('cancel', watchId)
}

function revoke(watchId: string) {
  asking.value = ''
  emit('revoke', watchId)
}
</script>

<template>
  <section
    v-if="rows.length"
    class="watches-section"
  >
    <SectionHeader
      :title="t('workItem.watches.title')"
      :count="rows.length"
    />
    <ul class="watches">
      <li
        v-for="row in rows"
        :key="row.id"
        class="watch"
        :data-watch="row.id"
      >
        <p
          class="watch-condition"
          data-watch-part="condition"
        >
          <RichText
            :source="row.condition"
            inline
          />
        </p>
        <VButton
          v-if="writable && row.waits"
          v-tooltip.name="t('workItem.watches.cancel')"
          class="watch-cancel"
          variant="ghost"
          size="inline"
          :disabled="saving"
          :aria-label="t('workItem.watches.cancelOne', { condition: row.condition })"
          :aria-expanded="isAsking(row.id, 'cancel')"
          icon
          @click="ask(row.id, 'cancel')"
        >
          <VIcon
            name="close"
            :size="16"
          />
        </VButton>
        <p
          v-if="row.wrong"
          class="watch-detail watch-wrong"
          data-watch-part="script"
        >
          {{ row.wrong }}
        </p>
        <p
          v-else-if="row.script"
          class="watch-detail"
          data-watch-part="script"
        >
          {{ row.script }}
        </p>
        <p
          v-if="row.does"
          class="watch-detail"
          data-watch-part="detail"
        >
          {{ row.does }}
        </p>
        <p
          class="watch-detail"
          data-watch-part="detail"
        >
          <span class="watch-until"
            >{{ row.until
            }}<span
              class="watch-dot"
              aria-hidden="true"
              >·</span
            ></span
          >
          <span
            v-tooltip.detail="row.agent"
            class="watch-by"
            >{{ row.before
            }}<SessionLink
              :session="row.session"
              :fallback="row.by"
          /></span>
        </p>
        <VDisclosure
          v-if="row.output"
          class="watch-output"
        >
          <template #summary>{{ t('workItem.watches.script.output') }}</template>
          <pre class="watch-written">{{ row.output }}</pre>
        </VDisclosure>
        <VButton
          v-if="writable && row.approved"
          class="watch-revoke"
          variant="ghost"
          size="inline"
          :aria-expanded="isAsking(row.id, 'revoke')"
          @click="ask(row.id, 'revoke')"
        >
          {{ t('workItem.watches.script.revoke') }}
        </VButton>
        <ConfirmStrip
          v-if="isAsking(row.id, 'cancel')"
          class="watch-asking"
          tone="danger"
          :message="t('workItem.watches.question')"
          :confirm-label="t('workItem.watches.confirm')"
          :cancel-label="t('workItem.watches.keep')"
          @confirm="cancel(row.id)"
          @cancel="asking = ''"
        />
        <ConfirmStrip
          v-if="isAsking(row.id, 'revoke')"
          class="watch-asking"
          tone="danger"
          :message="t('workItem.watches.script.revokeQuestion')"
          :confirm-label="t('workItem.watches.script.revoke')"
          :cancel-label="t('workItem.watches.script.revokeKeep')"
          @confirm="revoke(row.id)"
          @cancel="asking = ''"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.watches-section {
  display: grid;
  gap: var(--space-heading-content);
}

.watches {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The condition across the width and the cancel at the end of its first line; under the
   condition, on quiet lines, what it does, then until when and who set it, and the question
   under them all. */
.watch {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0 var(--space-2);
  align-items: start;
}

/* Set as a condition's step is: its padding and line height add up to the cancel's height, which
   centres the first line on the cancel however the words then wrap. */
.watch-condition {
  padding-block: var(--space-1);
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* The parts wrap between them, the dot kept with the part before it, so no line starts with
   one; a session's start keeps to its line. */
.watch-detail {
  display: flex;
  flex-wrap: wrap;
  grid-column: 1;
  gap: 0 var(--space-2);
  align-items: baseline;
  min-width: 0;
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.watch-wrong {
  color: var(--color-danger);
}

.watch-output {
  grid-column: 1 / -1;
  margin-block: var(--space-1);
}

.watch-written {
  position: relative;
  max-height: 16rem;
  padding: var(--space-2);
  margin: 0;
  font: var(--font-code);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  overflow: auto;
}

.watch-revoke {
  grid-column: 1;
  justify-self: start;
}

.watch-until {
  white-space: nowrap;
}

.watch-dot {
  margin-inline-start: var(--space-2);
}

.watch-by {
  min-width: 0;
  overflow-wrap: anywhere;
}

.watch-asking {
  grid-column: 1 / -1;
  margin-top: var(--space-2);
}
</style>
