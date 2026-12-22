<script setup lang="ts">
/**
 * A holder as a card prints it, and the way to its session: who it is, shortened as
 * everywhere, and an `OpenAction` when there is a session behind them. A person, a
 * browser or a label that cannot name a session stays the text it always was.
 */
import { computed } from 'vue'

import OpenAction from '@/features/session-open/OpenAction.vue'

import type { Executor } from '@/shared/api/executorModel.ts'
import { actorName, actorSession, holderName, sessionStart } from '@/shared/lib/actor.ts'
import { useSessionLabel } from '@/shared/lib/sessionReading.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = withDefaults(
  defineProps<{
    /** The holder as it was written. */
    holder: string
    /** Say what a session holding it does now, and when it or a subagent last gave a sign. */
    activity?: boolean
    detail?: string
    executor?: Executor | null
    size?: 'compact' | 'inline'
    variant?: 'ghost' | 'text'
  }>(),
  { detail: '', executor: null, size: 'inline', variant: 'text' },
)

const label = useSessionLabel() ?? sessionStart
const visible = computed(() => label(actorSession(props.holder)))
const name = computed(() => holderName(props.holder, visible.value))
const actor = computed(() =>
  actorSession(props.holder) === props.executor?.session ? actorName(props.holder) : undefined,
)
const activity = computed(() => props.activity && !props.executor?.agent)
/** The holder as it was written, where the line shortens it; nothing where it says it all. */
const whole = computed(() => (props.holder === name.value ? undefined : props.holder))
/** The holder as it was written, which the line shortens, and what they are to the item. */
const lines = computed(() => [props.holder, props.detail].filter(Boolean).join('\n'))
</script>

<template>
  <OpenAction
    v-if="executor?.session"
    :session="executor.session"
    :session-label="visible"
    :executor="executor"
    :name="name"
    :actor="actor"
    :activity="activity"
    :signal="props.activity"
    :detail="lines"
    :size="size"
    :variant="variant"
  />
  <span
    v-else
    v-tooltip.detail="whole"
    class="executor-link-name"
    >{{ name
    }}<SessionCopy
      v-if="visible"
      :session="visible"
      visible-only
  /></span>
</template>

<style scoped>
/* As high in its line as a button's words stand in theirs, so a step's holder reads at one
   height whether it can be pressed or not. */
.executor-link-name {
  min-width: 0;
  padding: calc(var(--space-1) - var(--space-hair)) 0 var(--space-1) var(--space-fill-inset);
  overflow-wrap: anywhere;
  white-space: normal;
}
</style>
