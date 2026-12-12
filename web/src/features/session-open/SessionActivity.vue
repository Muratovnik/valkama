<script setup lang="ts">
/**
 * A session's own turn, on its card and in the conversation. The latter can narrow the
 * action to a fresh tool category. The words never contain tool names or arguments.
 * data-session-activity names the state whose sign and words stand together.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { liveSign } from '@/shared/lib/liveSign.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{
  turn: SessionTurn
  tool?: { at: number; name: string } | null
}>()
const { t } = useI18n()
const reason = computed(() => (props.turn.state === 'waiting' ? props.turn.wait_reason : undefined))
const sign = computed(() => liveSign(props.turn.state, Boolean(reason.value)))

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
      :size="16"
    />
    <span class="turn-words">{{ words }}</span>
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

@media (prefers-reduced-motion: no-preference) and (forced-colors: none) {
  @supports (background-clip: text) {
    .session-activity[data-session-activity='working'] .turn-words {
      color: transparent;
      background-image: linear-gradient(
        105deg,
        var(--color-text-muted) 35%,
        var(--color-text) 50%,
        var(--color-text-muted) 65%
      );
      background-clip: text;
      background-size: 250% 100%;
      animation: turn-light 2.4s linear infinite;
    }
  }
}

@keyframes turn-light {
  from {
    background-position: 100% 0;
  }

  to {
    background-position: 0 0;
  }
}
</style>
