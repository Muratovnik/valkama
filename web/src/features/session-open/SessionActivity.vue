<script setup lang="ts">
/**
 * A session's own turn, on its card and in the conversation. The latter can narrow the
 * action to a fresh tool category. The words never contain tool names or arguments.
 * A request for the person also says how long ago the client reported it, in the live queue's
 * words. data-session-activity names the state whose sign and words stand together.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { liveSign } from '@/shared/lib/liveSign.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{
  turn: SessionTurn
  tool?: { at: number; name: string } | null
}>()
const { t } = useI18n()
const now = useMinuteClock()
const reason = computed(() => (props.turn.state === 'waiting' ? props.turn.wait_reason : undefined))
const sign = computed(() => liveSign(props.turn.state, Boolean(reason.value)))
/** Since the client's notice; nothing under a minute, as in the live queue. */
const asked = computed(() => {
  const elapsed = reason.value ? now.value - Date.parse(props.turn.since) : 0
  return elapsed >= MINUTE ? spanWords(elapsed, spanWordsOf(t), 1) : ''
})
const turnComplete = computed(() => props.turn.state === 'waiting' && !reason.value)

function category(name: string) {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
    case 'local_shell':
    case 'exec_command': {
      return 'command'
    }
    case 'Read': {
      return 'read'
    }
    case 'Edit':
    case 'Write':
    case 'apply_patch': {
      return 'edit'
    }
    case 'Glob':
    case 'Grep':
    case 'WebSearch': {
      return 'search'
    }
    default: {
      return 'tool'
    }
  }
}

const words = computed(() => {
  if (reason.value) return t(`liveWork.waitReason.${reason.value}`)
  const { turn, tool } = props
  const action =
    turn.state === 'working' && tool && tool.at >= Date.parse(turn.since)
      ? category(tool.name)
      : turn.state
  return t(`liveWork.turn.${action}`)
})
</script>

<template>
  <span
    class="session-activity"
    :data-session-activity="sign"
  >
    <SessionSign
      v-if="sign"
      :sign="sign"
      :turn-complete="turnComplete"
      :size="16"
    />
    <span class="turn-words">
      {{ words
      }}<time
        v-if="asked"
        :datetime="turn.since"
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
