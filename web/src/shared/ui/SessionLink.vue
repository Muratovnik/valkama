<script setup lang="ts">
/**
 * A conversation, drawn the same wherever one is named: its name, which opens it in Valkama. The
 * rest of what is known of it, its client, its folder, its id to copy and the way to its own
 * client, is on the card that a rest of the pointer or the keyboard's focus brings up
 * (`SessionCard`), so no surface draws its own signs round a name.
 *
 * `live` puts the sign of what the conversation does now before its name, for a surface where
 * somebody is at work: a holder, an agent. A subagent goes by the name it was started with, or as
 * one of its conversation where nobody named it.
 *
 * Where nothing can be opened, another store's record or a holder who is no session, the words
 * the record was signed with stand as text. While the name is being read those words are kept from
 * sight for a moment: drawn at once, «claude» turned into the conversation's name before the eyes.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { liveSign } from '@/shared/lib/liveSign.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { knownSession, useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** The whole id; empty where the record names no session. */
  session: string | null | undefined
  agent?: string | null
  client?: string | null
  /** What the record was signed with, for a conversation nothing is known of. */
  fallback?: string
  live?: boolean
  /** The name to draw in place of the conversation's own: a subagent's, an author's. */
  name?: string
}>()
const { t } = useI18n()
const reader = useTranscriptOpening()
const { awaited, nameOf, subagentOf } = useSessionNames()

const words = computed(() => {
  if (props.name) return props.name
  const conversation = nameOf(props.session ?? '')
  return props.agent
    ? subagentOf(conversation || props.fallback || '')
    : conversation || props.fallback || t('session.plain')
})
const naming = computed(() => !props.name && awaited(props.session ?? ''))
const target = computed(() =>
  props.session &&
  reader.available(props.session, props.client) &&
  knownSession(props.session) !== null
    ? {
        session_id: props.session,
        ...(props.client ? { client: props.client } : {}),
        ...(props.agent ? { agent_id: props.agent, sessionTitle: words.value } : {}),
      }
    : null,
)
const turn = computed(() =>
  props.live && props.session && !props.agent ? reader.turn(props.session) : undefined,
)
const reason = computed(() =>
  turn.value?.state === 'waiting' ? turn.value.wait_reason : undefined,
)
const sign = computed(() => liveSign(turn.value?.state, Boolean(reason.value)))
const turnComplete = computed(() => turn.value?.state === 'waiting' && !reason.value)
const doing = computed(() => {
  if (reason.value) return t(`liveWork.waitReason.${reason.value}`)
  return turn.value ? t(`liveWork.turn.${turn.value.state}`) : ''
})
const drawn = computed((): RichInline[] => [
  {
    kind: 'reference',
    reference: { kind: 'session', value: props.session ?? '' },
    code: false,
    caption: [{ kind: 'text', text: words.value }],
  },
])
provideReferenceLinks((reference, parent) => {
  if (reference.kind !== 'session' || reference.value !== props.session) return parent(reference)
  const opened = target.value
  return (
    opened && {
      title: t('transcript.read'),
      open: () => reader.open?.(opened),
      preview: reader.preview?.(opened),
    }
  )
})
</script>

<template>
  <span
    class="session-link"
    :class="{ 'has-sign': sign, 'is-naming': naming }"
    ><span
      v-if="sign"
      v-tooltip.name="doing"
      class="session-link-sign"
      role="img"
      :aria-label="doing"
      :data-session-activity="sign"
      ><SessionSign
        :sign="sign"
        :turn-complete="turnComplete" /></span
    ><RichInlines :nodes="drawn"
  /></span>
</template>

<style scoped>
.session-link {
  min-width: 0;
  color: var(--color-text);
  overflow-wrap: anywhere;

  &.has-sign {
    display: inline-flex;
    gap: var(--space-2);
    align-items: baseline;
  }
}

/* A read that takes longer than half a second, or fails, leaves the record's own words. */
.is-naming {
  animation: session-words var(--duration-quick) 0.5s backwards;
}

@keyframes session-words {
  from {
    opacity: 0;
  }
}

/* Its middle on the middle of the name's letters, which a glyph set on their baseline is not. */
.session-link-sign {
  display: inline-flex;
  flex: none;
  translate: 0 var(--space-half);
}
</style>
