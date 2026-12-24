<script setup lang="ts">
/**
 * The sessions stopped in the middle of a turn until a person answers them in their client, the
 * longest wait first. Each says why it waits, a question, a permission or a quota, and for how
 * long, opens its session and names the task it works on. The answer itself is given in the
 * client: these rows are only the way there. The row leaves with the next read after it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WaitingSession } from '@/shared/api/inputRequestModel.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { ranIn } from '@/shared/lib/sessionNames.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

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
      age: spanWords(Math.max(0, now.value - Date.parse(row.since)), spanWordsOf(t)),
      place: ranIn(row),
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
      <SessionLink
        class="waiting-name"
        :session="row.session"
        :client="row.client"
        :fallback="row.title || row.folder"
        live
      />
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
        <span v-else-if="row.place">{{ row.place }}</span>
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

.waiting-why {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: center;
  min-width: 0;
  margin: 0;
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
