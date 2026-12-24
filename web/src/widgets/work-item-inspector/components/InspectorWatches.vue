<script setup lang="ts">
/**
 * The watches waiting on an item, on Overview: each its condition, then one
 * quiet line saying what it does when the condition comes, until when it waits and which session
 * set it, as every surface prints a session (`SessionStart`). Nothing stands here while none
 * waits: the record carries only the waiting ones, and an ended watch is read from the history.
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
 * `data-watch-part`, `condition` or `detail`, by which a check measures them.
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
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem; writable: boolean }>()
const emit = defineEmits<{ cancel: [watchId: string] }>()

const { t } = useI18n()
const saving = useCardWrite()
const composed = useComposedText()
const { nameOf } = useSessionNames()

/** The watch whose cancel is being asked; one at a time. */
const asking = ref('')

const when = useMoment()

const rows = computed(() =>
  (props.item.watches ?? [])
    .filter((watch) => watch.state === 'waiting')
    .map((watch) => {
      const by = watch.by.agent_id
        ? t('workItem.watches.byAgent', { agent: agentIdStart(watch.by.agent_id) })
        : t('workItem.watches.bySession')
      return {
        id: watch.watch_id,
        condition: composed.watch(watch.condition_message),
        does: t(`workItem.watches.action.${watch.action}.${watch.wakes}`),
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
const isAsking = (watchId: string) => asking.value === watchId

function confirm(watchId: string) {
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
          v-if="writable"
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
        <ConfirmStrip
          v-if="isAsking(row.id)"
          class="watch-asking"
          tone="danger"
          :message="t('workItem.watches.question')"
          :confirm-label="t('workItem.watches.confirm')"
          :cancel-label="t('workItem.watches.keep')"
          @confirm="confirm(row.id)"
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
