<script setup lang="ts">
/**
 * The watches waiting on an item, on Overview: each its condition, then one
 * quiet line saying what it does when the condition comes, until when it waits and which session
 * set it, as every surface prints a session (`SessionStart`). Nothing stands here while none
 * waits: an ended watch is read from the history, except one whose script broke, which the record
 * carries until its time runs out, with how it broke in place of what it would have done.
 *
 * A watch another build of Valkama wrote, whose condition or action this one does not know, stands
 * here as any other and says so by its name: it does nothing, and its time ends it.
 *
 * The owner cancels any of them. The «×» at a row's end asks first, in place under the row, since
 * a cancelled watch never fires and its setter is not woken about it; the host makes the write
 * (`cancel`), so a refusal stands in the card's band in the server's words as every write's does,
 * and the card reads the item again, which takes the row away.
 *
 * One Valkama reads over the network says how its checks go under its condition: what stands there
 * now, when it was read, and since when and why it cannot be. A site's words in it are plain text.
 *
 * Where the session will not be woken as long as the watch waits, a line of its own says until when
 * it will, or why it will not. Where it will, the words of the action say all there is.
 *
 * A signal's note is kept on a watch that fired, never on a waiting one, so no row shows one.
 *
 * The condition is said in the interface's words from its key and values (`useComposedText`); the
 * server's English is what an agent reads.
 *
 * Each row carries `data-watch` with its id, and its condition and its quiet lines
 * `data-watch-part`, `condition`, `checked`, `wake`, `detail` or `ended`, by which a check measures them.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCardWrite } from '@/widgets/work-item-inspector/utils/cardWrite.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { watchActionWord } from '@/shared/api/watchModel.ts'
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
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem; writable: boolean }>()
const emit = defineEmits<{ cancel: [watchId: string] }>()

type Watch = NonNullable<WorkItem['watches']>[number]

const { t } = useI18n()
const saving = useCardWrite()
const composed = useComposedText()
const { nameOf } = useSessionNames()

/** The watch whose cancel is being asked about; one at a time. */
const asking = ref('')
/** Whether this watch's cancel is asked about, which its «×» says it has opened. */
const isAsking = (watchId: string) => asking.value === watchId

const when = useMoment()

/**
 * What it does when its condition comes, or that this version knows no such action. The session
 * that set it is left out where it will not be woken, which `wakes` says with the reason.
 */
function does({ action, wakes, wake }: Watch) {
  const word = watchActionWord(action)
  if (word === 'unknown') return t('workItem.watches.action.unknown', { action })
  if (!wake || wake.will) return t(`workItem.watches.action.${word}.${wakes}`)
  if (wakes === 'all') return t(`workItem.watches.action.${word}.rest`)
  return word === 'wake' ? '' : t(`workItem.watches.action.${word}.none`)
}

/** Until when its session can be woken, when the watch waits longer, or why it cannot be. */
function wakes({ expires_at: expires, wake }: Watch) {
  if (!wake) return ''
  if (!wake.will) return t(`workItem.watches.wake.${wake.reason}`)
  return Date.parse(wake.until) < Date.parse(expires)
    ? t('workItem.watches.wake.until', { date: when(wake.until) })
    : ''
}

const rows = computed(() =>
  (props.item.watches ?? [])
    .filter(
      ({ outcome_message: ended, state }) => state === 'waiting' || ended?.key === 'script_broken',
    )
    .map((watch) => {
      const waits = watch.state === 'waiting'
      const by = watch.by.agent_id
        ? t('workItem.watches.byAgent', { agent: agentIdStart(watch.by.agent_id) })
        : t('workItem.watches.bySession')
      return {
        id: watch.watch_id,
        condition: composed.watch(watch.condition_message),
        waits,
        checked: watch.checked ? composed.checked(watch.checked).join(' · ') : '',
        does: waits ? does(watch) : '',
        wake: wakes(watch),
        /** How its script broke. */
        ended: watch.outcome_message ? composed.outcome(watch.outcome_message) : '',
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

function cancel(watchId: string) {
  asking.value = ''
  emit('cancel', watchId)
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
          :aria-expanded="isAsking(row.id)"
          icon
          @click="asking = row.id"
        >
          <VIcon
            name="close"
            :size="16"
          />
        </VButton>
        <p
          v-if="row.checked"
          class="watch-detail"
          data-watch-part="checked"
        >
          {{ row.checked }}
        </p>
        <p
          v-if="row.ended"
          class="watch-detail watch-broken"
          data-watch-part="ended"
        >
          {{ row.ended }}
        </p>
        <p
          v-if="row.does"
          class="watch-detail"
          data-watch-part="detail"
        >
          {{ row.does }}
        </p>
        <p
          v-if="row.wake"
          class="watch-detail"
          data-watch-part="wake"
        >
          {{ row.wake }}
        </p>
        <p
          class="watch-detail inline-facts"
          data-watch-part="detail"
        >
          <span
            v-if="row.waits"
            class="watch-until"
            >{{ row.until }}</span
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
        <ConfirmStrip
          v-if="isAsking(row.id)"
          class="watch-asking"
          tone="danger"
          :message="t('workItem.watches.question')"
          :confirm-label="t('workItem.watches.confirm')"
          :cancel-label="t('workItem.watches.keep')"
          @confirm="cancel(row.id)"
          @cancel="asking = ''"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped src="@/widgets/work-item-inspector/components/inlineFacts.css"></style>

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

/* What it does, and under it until when and who set it, which wrap between them. */
.watch-detail {
  grid-column: 1;
  min-width: 0;
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.watch-broken {
  color: var(--color-danger);
}

.watch-until {
  white-space: nowrap;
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
