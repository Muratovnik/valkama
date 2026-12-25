<script setup lang="ts">
/**
 * The reader of one session's conversation, in a tab. What its head offers is about this
 * conversation; its agents and what they said open in a pane beside it, or over it
 * where there is no room beside.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AgentsPane from '@/features/session-open/AgentsPane.vue'
import OpenAction from '@/features/session-open/OpenAction.vue'
import { useSessionFacts } from '@/features/session-open/sessionFacts.ts'
import { branchKey } from '@/features/session-open/transcriptBranches.ts'
import type { TranscriptBranch } from '@/features/session-open/transcriptBranches.ts'
import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'
const props = withDefaults(
  defineProps<{
    target: TranscriptSelection
    active?: boolean
  }>(),
  {
    active: true,
  },
)
const emit = defineEmits<{
  /** What the session behind `target` goes by, once its journal was read, and when it changes. */
  named: [name: string, known: boolean]
}>()
const { t } = useI18n()
const factsOf = useSessionFacts()
const { nameOf } = useSessionNames()
/** The name of the conversation the reader was opened on, for the tab that holds it. */
const facts = computed(() => factsOf(props.target))
watch(
  [() => facts.value.title, () => facts.value.known],
  ([name, known]) => emit('named', name, known),
  { immediate: true },
)
const actionLabel = computed(() => (props.target.agent_id ? t('open.action.parent') : undefined))
const family = computed(() => {
  const { client } = props.target
  return client ? sessionFamilyOf(client) : undefined
})
const main = useTemplateRef('main')
const pane = useTemplateRef<InstanceType<typeof AgentsPane>>('pane')
const agentsButton = useTemplateRef<HTMLElement>('agentsButton')
const jumps = computed(() => (props.active ? (main.value?.jumps ?? []) : []))
/** A page keeps the conversation it was opened on, so another one is another page. */
const mainKey = computed(() => branchKey(props.target))
/** The conversation an agent opened by itself belongs to. */
const owner = computed(() => (props.target.agent_id ? nameOf(props.target.session_id) : ''))

const find = () => main.value?.find()

const agentsOpen = ref(false)
let trigger: HTMLElement | null = null
const branches = computed(() => main.value?.branches ?? new Map<string, TranscriptBranch>())
const running = computed(() => [...branches.value.values()].filter((row) => row.running).length)
/** «1 из 12» while some work: the turning sign beside the whole number said that all of them do. */
const agentsCount = computed(() => {
  const count = branches.value.size
  return running.value ? t('transcript.agentsOf', { count, running: running.value }) : count
})
const agentsLabel = computed(() => {
  const count = branches.value.size
  return running.value
    ? t('transcript.agentsRunning', { count, running: running.value })
    : t('transcript.children', { count })
})
watch(
  () => props.target,
  () => {
    agentsOpen.value = false
  },
)
async function toggleAgents() {
  if (agentsOpen.value) {
    await closeAgents()
    return
  }
  trigger = null
  agentsOpen.value = true
  await nextTick()
  pane.value?.focusList()
}
async function openAgent(target: TranscriptTarget, from: HTMLElement) {
  trigger = from
  agentsOpen.value = true
  await nextTick()
  await pane.value?.open(target)
}
async function closeAgents() {
  agentsOpen.value = false
  await nextTick()
  // The line of the journal it was opened from, or the button where there is none.
  const to = trigger?.isConnected
    ? trigger
    : agentsButton.value?.querySelector<HTMLElement>('button')
  if (props.active) moveFocus(to)
}
</script>
<template>
  <section
    class="workspace-conversation"
    :aria-label="t('transcript.title')"
  >
    <div class="conversation-tools reach-compact-row">
      <slot name="reader-actions" />
      <slot name="actions" />
      <span
        v-if="branches.size"
        ref="agentsButton"
        class="agents-button"
      >
        <VButton
          v-tooltip.name="agentsLabel"
          variant="text"
          size="compact"
          :aria-label="agentsLabel"
          :aria-expanded="agentsOpen"
          data-conversation-agents
          @click="toggleAgents"
        >
          <SessionSign
            v-if="running"
            sign="working"
            :size="16"
          />
          <VIcon
            v-else
            name="agent"
            :size="16"
          />
          {{ agentsCount }}
        </VButton>
      </span>
      <VButton
        v-tooltip.name="t('transcript.find')"
        variant="ghost"
        size="compact"
        :aria-label="t('transcript.find')"
        data-conversation-find
        icon
        @click="find"
      >
        <VIcon
          name="search"
          :size="16"
        />
      </VButton>
      <SessionCopy
        size="compact"
        :session="target.session_id"
        :agent="target.agent_id"
      />
      <VMenu
        v-if="jumps.length"
        icon="format-list"
        size="compact"
        :entries="jumps"
        :label="t('transcript.navigate')"
      />
      <OpenAction
        size="compact"
        :action="actionLabel"
        :session="target.session_id"
        :family="family"
        icon
      />
    </div>
    <div class="transcript-pages">
      <div
        class="transcript-split"
        :class="{ 'with-agents': agentsOpen }"
      >
        <div class="transcript-main">
          <p
            v-if="owner"
            v-tooltip.clipped="owner"
            class="transcript-owner one-line"
          >
            {{ owner }}
          </p>
          <TranscriptConversation
            :key="mainKey"
            ref="main"
            class="transcript-page"
            :target="target"
            :active="active"
            @child="openAgent"
          />
        </div>
        <AgentsPane
          v-if="agentsOpen"
          ref="pane"
          class="transcript-agents"
          :active="active"
          :live="main?.active ?? false"
          :branches="branches"
          @close="closeAgents"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.workspace-conversation {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  height: 100%;
  min-height: 0;
  container-type: inline-size;
}

.conversation-tools {
  --size-control-height: var(--size-control-target);

  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  min-height: var(--size-control-target);

  /* The focus ring of its buttons stands outside them, and the panel cuts what passes its edge. */
  padding-block-start: var(--space-1);
  padding-inline: var(--space-dialog-inset);
}

.agents-button {
  display: contents;
}

.transcript-pages {
  --space-owner-inset: max(var(--size-page-inset), calc((100cqi - var(--size-reading-column)) / 2));

  min-width: 0;
  min-height: 0;
  container-type: inline-size;
}

.transcript-split {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  block-size: 100%;
}

.transcript-main {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.transcript-page {
  grid-row: 2;
}

.transcript-owner {
  padding-inline: var(--space-owner-inset);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* With no room beside it, the pane covers the conversation, which keeps its place under it and
   leaves the way of Tab and of a screen reader. */
.with-agents {
  & > .transcript-main {
    visibility: hidden;
  }

  & > .transcript-agents {
    position: absolute;
    inset: 0;
    border: 0;
  }
}

@container (width >= 1040px) {
  .with-agents {
    grid-template-columns: minmax(0, 1fr) clamp(24rem, 36cqi, var(--size-reading-column));

    & > .transcript-main {
      visibility: visible;
    }

    & > .transcript-agents {
      position: static;
      border-inline-start: 1px solid var(--color-rule);
    }
  }
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
