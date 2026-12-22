<script setup lang="ts">
/**
 * The sessions stopped in the middle of a turn until a person answers them in their client, the
 * longest wait first. Each says why it waits, a question, a permission or a quota, and for how
 * long, opens its session and names the task it works on. The answer itself is given in the
 * client: these rows are only the way there. The row leaves with the next read after it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import type { WaitingSession } from '@/shared/api/inputRequestModel.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { conversationName } from '@/shared/lib/actor.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

const props = defineProps<{ sessions: readonly WaitingSession[] }>()
const emit = defineEmits<{ select: [target: PlanningTarget] }>()
const { t } = useI18n()
const now = useMinuteClock()
const rows = computed(() =>
  props.sessions.map((row) => {
    const target =
      row.reference && row.space_ref
        ? { reference: row.reference, space_ref: row.space_ref, writable: true }
        : null
    return {
      ...row,
      name: conversationName(row),
      age: spanWords(Math.max(0, now.value - Date.parse(row.since)), spanWordsOf(t)),
      target,
      href: target ? serializePlatformRoute(planningTargetRoute(target)) : undefined,
    }
  }),
)
function openTask(event: MouseEvent, target: PlanningTarget) {
  if (takeLinkPress(event)) emit('select', target)
}
</script>

<template>
  <ul
    class="waiting-sessions"
    :aria-label="t('requests.hub.sessions')"
  >
    <li
      v-for="row in rows"
      :key="row.session"
      class="waiting-session"
      :data-waiting-session="row.session"
    >
      <div class="waiting-name">
        <TranscriptAction
          :session="row.session"
          :client="row.client"
          :label="row.name"
          :session-title="row.name"
          :short-id="row.name"
        />
        <OpenAction
          :transcript="false"
          :family="sessionFamilyOf(row.client)"
          :session="row.session"
          destination
        />
      </div>
      <p class="waiting-why">
        <strong class="waiting-reason">{{ t(`liveWork.waitReason.${row.reason}`) }}</strong>
        <time :datetime="row.since">{{ row.age }}</time>
        <a
          v-if="row.target"
          class="waiting-task"
          :href="row.href"
          @click="openTask($event, row.target)"
          @auxclick="openTask($event, row.target)"
          >{{ row.reference }} {{ row.task }}</a
        >
        <span v-else>{{ t('requests.hub.sessionOnly') }}</span>
      </p>
    </li>
  </ul>
</template>

<style scoped>
.waiting-sessions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.waiting-session {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
}

.waiting-name,
.waiting-why {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: center;
  min-width: 0;
  margin: 0;
}

.waiting-why {
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.waiting-reason {
  color: var(--color-text);
  font: inherit;
}

.waiting-task {
  min-width: 0;
}
</style>
