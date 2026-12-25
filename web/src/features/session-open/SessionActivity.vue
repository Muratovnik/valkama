<script setup lang="ts">
/**
 * What a session does now (`sessionDoing`), on its card and in the conversation. The latter can
 * narrow the action to a fresh tool category. The words never contain tool names or arguments.
 * A question put to the person reads as asked from the call itself: the client's notice of it
 * comes some seconds after, and until then the turn read as one more tool at work.
 * A request for the person also says how long ago the client reported it, in the panel's
 * words. data-session-activity names the state whose sign and words stand together.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { toolKind } from '@/features/session-open/toolWords.ts'
import type { ToolKind } from '@/features/session-open/toolWords.ts'

import { doingSign, doingWords } from '@/shared/lib/sessionDoing.ts'
import type { SessionDoing } from '@/shared/lib/sessionDoing.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{
  doing: SessionDoing
  tool?: { at: number; name: string } | null
}>()
const { t } = useI18n()
const now = useMinuteClock()
/** The tool the open turn called last, while nothing has answered it. */
const fresh = computed(() => {
  const { doing, tool } = props
  if (doing.state !== 'working' || !doing.since || !tool) return null
  return tool.at >= Date.parse(doing.since) ? tool : null
})
const shown = computed<SessionDoing>(() =>
  fresh.value && toolKind(fresh.value.name) === 'ask'
    ? {
        ...props.doing,
        state: 'asks',
        since: new Date(fresh.value.at).toISOString(),
        reason: 'question',
      }
    : props.doing,
)
const sign = computed(() => doingSign(shown.value.state))
const turnComplete = computed(() => shown.value.state === 'turnComplete')
const since = computed(() => shown.value.since ?? undefined)
/** Since the client's notice; nothing under a minute, as in the panel. */
const asked = computed(() => {
  const { since, state } = shown.value
  const elapsed = state === 'asks' && since ? now.value - Date.parse(since) : 0
  return elapsed >= MINUTE ? spanWords(elapsed, spanWordsOf(t), 1) : ''
})

/** The kinds of action the words name; any other tool is a tool. */
const NAMED = new Set<ToolKind>(['command', 'edit', 'read', 'search'])
function category(name: string) {
  const kind = toolKind(name)
  return NAMED.has(kind) ? kind : 'tool'
}

const words = computed(() =>
  fresh.value && shown.value.state === 'working'
    ? t(`liveWork.turn.${category(fresh.value.name)}`)
    : doingWords(t, shown.value),
)
</script>

<template>
  <span
    class="session-activity"
    :data-session-activity="sign"
  >
    <SessionSign
      :sign="sign"
      :turn-complete="turnComplete"
      :size="16"
    />
    <span class="turn-words">
      {{ words
      }}<time
        v-if="asked"
        :datetime="since"
        >{{ ` · ${asked}` }}</time
      >
      <span
        v-if="sign === 'working'"
        class="turn-light"
        aria-hidden="true"
        :data-words="words"
      />
    </span>
  </span>
</template>

<style scoped>
.session-activity {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* Only a narrow strip of lighter letters travels. The words beneath stay legible. */
@media (prefers-reduced-motion: no-preference) and (forced-colors: none) {
  .turn-words {
    position: relative;
  }

  .turn-light {
    position: absolute;
    inset: 0;
    color: var(--color-text);
    animation: turn-light 2.4s linear infinite;
    pointer-events: none;

    &::before {
      content: attr(data-words);
    }
  }
}

@keyframes turn-light {
  from {
    clip-path: polygon(-35% 0, 0 0, -6% 100%, -41% 100%);
  }

  to {
    clip-path: polygon(106% 0, 141% 0, 135% 100%, 100% 100%);
  }
}
</style>
