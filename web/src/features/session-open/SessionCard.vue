<script setup lang="ts">
/**
 * What is known of a conversation beside its name, on the card its name brings up (`SessionLink`):
 * what it does now and its last sign of work, its client, its folder and when it began, its id to
 * copy and the way to open it in its own client. A subagent's card names the conversation it
 * works for, which is what its client opens: nothing smaller can be opened there.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import SessionActivity from '@/features/session-open/SessionActivity.vue'
import { useSessionFacts } from '@/features/session-open/sessionFacts.ts'
import SessionSignal from '@/features/session-open/SessionSignal.vue'

import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'

const props = defineProps<{ target: TranscriptSelection }>()
const { t } = useI18n()
/** A subagent's own id is what its record is searched by. */
const id = computed(() => props.target.agent_id ?? props.target.session_id)
const card = useTemplateRef<HTMLElement>('card')
const factsOf = useSessionFacts()
const said = computed(() => factsOf(props.target))
const reader = useTranscriptOpening()
/** What a subagent does is not what its conversation does. */
const own = computed(() => (props.target.agent_id ? null : reader.doing(props.target.session_id)))
/** A turn that ended says so itself; its last sign of work adds nothing to that. */
const signals = computed(() => !own.value || ['waiting', 'working'].includes(own.value.state))
const action = computed(() => (props.target.agent_id ? t('open.action.parent') : undefined))
</script>

<template>
  <div
    ref="card"
    class="session-card"
  >
    <p
      v-slash-breaks="said.title"
      class="session-card-name"
      aria-hidden="true"
    />
    <p class="session-card-line">
      <SessionActivity
        v-if="own"
        :doing="own"
      />
      <SessionSignal
        v-if="signals"
        :region="card"
        :target="target"
        :doing="own"
      />
    </p>
    <p
      v-if="said.facts"
      class="session-card-line"
      aria-hidden="true"
    >
      {{ said.facts }}
    </p>
    <p class="session-card-line">
      <span class="session-card-id">{{ id }}</span>
      <SessionCopy
        :session="target.session_id"
        :agent="target.agent_id"
      />
    </p>
    <OpenAction
      class="session-card-open"
      :action="action"
      :family="said.family"
      :session="target.session_id"
    />
  </div>
</template>

<style scoped>
.session-card {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.session-card-name,
.session-card-line {
  margin: 0;
  overflow-wrap: anywhere;
}

.session-card-name {
  color: var(--color-tooltip-text);
  font: var(--font-name);
}

.session-card-line {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: center;

  /* What it does, where nothing is known of that. */
  &:empty {
    display: none;
  }
}

.session-card-id {
  font-family: var(--font-family-mono);
}

.session-card-open {
  justify-self: start;
}
</style>
