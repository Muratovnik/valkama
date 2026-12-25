<script setup lang="ts">
/**
 * The agents of a conversation beside it: their list, and over the list the conversation of the
 * one chosen, there or in the journal. The arrow goes back a step, to the agent that launched
 * this one or to the list, and the reader is put back on the row they left. Escape inside goes back
 * the same step, and from the list closes the pane: left to the workspace, it closed the whole
 * conversation the pane stands in.
 */
import { computed, nextTick, shallowReactive, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import ConversationAgents from '@/features/session-open/ConversationAgents.vue'
import { branchKey } from '@/features/session-open/transcriptBranches.ts'
import type { TranscriptBranch } from '@/features/session-open/transcriptBranches.ts'
import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  /** The conversation the pane stands beside is on screen. */
  active: boolean
  branches: ReadonlyMap<string, TranscriptBranch>
  /** That conversation is live, so what its agents do now can be asked for. */
  live: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

type Page = InstanceType<typeof TranscriptConversation>
interface Step {
  key: string
  target: TranscriptTarget
  /** What opened it here, when that stands in the pane: the way back leads to it. */
  trigger?: HTMLElement
}
const pane = useTemplateRef<HTMLElement>('pane')
const trail = shallowRef<readonly Step[]>([])
const pages = shallowReactive<Record<string, Page | null>>({})
const shown = computed(() => trail.value.at(-1))
const isShown = ({ key }: Step) => key === shown.value?.key
const page = computed(() => (shown.value ? pages[shown.value.key] : undefined))
const jumps = computed(() => page.value?.jumps ?? [])
const find = () => page.value?.find()
const title = computed(() => {
  if (!shown.value) return t('transcript.agents')
  const { target, key } = shown.value
  const owner = trail.value.at(-2)
  const label = (owner && pages[owner.key]?.labelFor(target)) || props.branches.get(key)?.label
  return label || t('transcript.subagent')
})
const backLabel = computed(() =>
  t(trail.value.length > 1 ? 'transcript.parent' : 'transcript.allAgents'),
)

function focusShown() {
  const place = shown.value ? '[data-agent-shown="true"] [role="region"]' : '[data-agents-list]'
  moveFocus(pane.value?.querySelector<HTMLElement>(place), { preventScroll: true })
}
/** Shows an agent chosen in the journal of the conversation beside, or in the list. */
async function open(target: TranscriptTarget, trigger?: HTMLElement) {
  trail.value = [{ target, key: branchKey(target), trigger }]
  await nextTick()
  focusShown()
}
async function deeper(target: TranscriptTarget, trigger: HTMLElement) {
  const key = branchKey(target)
  const prior = trail.value.findIndex((step) => step.key === key)
  trail.value =
    prior >= 0 ? trail.value.slice(0, prior + 1) : [...trail.value, { target, key, trigger }]
  await nextTick()
  focusShown()
}
async function back() {
  const { trigger } = shown.value ?? {}
  trail.value = trail.value.slice(0, -1)
  await nextTick()
  if (trigger?.isConnected && pane.value?.contains(trigger)) moveFocus(trigger)
  else focusShown()
}

function stepBack(event: KeyboardEvent) {
  // The workspace's own handler lets a handled key be, and a menu or a dialog has taken it before.
  if (event.isComposing || event.defaultPrevented) return
  event.preventDefault()
  if (shown.value) void back()
  else emit('close')
}

/** Puts the reader on the list of the agents, where the pane opens. */
const focusList = () => moveFocus(pane.value?.querySelector<HTMLElement>('[data-agents-list]'))

defineExpose({ focusList, open })
</script>

<template>
  <!-- The key is heard here from the controls inside; the pane itself offers nothing to press. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <section
    ref="pane"
    class="agents-pane"
    :aria-label="t('transcript.agents')"
    data-agents-pane
    @keydown.esc="stepBack"
  >
    <header class="agents-head reach-compact-row">
      <VButton
        v-if="shown"
        v-tooltip.name="backLabel"
        variant="ghost"
        size="compact"
        :aria-label="backLabel"
        icon
        @click="back"
      >
        <VIcon
          name="arrow-left"
          :size="16"
        />
      </VButton>
      <!-- Its words are the text's own, which this rule cannot see into. -->
      <!-- eslint-disable-next-line vuejs-accessibility/heading-has-content -->
      <h3
        v-tooltip.clipped="title"
        class="agents-title one-line"
      >
        <RichText
          :source="title"
          inline
        />
      </h3>
      <VButton
        v-if="shown"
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
      <VMenu
        v-if="jumps.length"
        icon="format-list"
        size="compact"
        :entries="jumps"
        :label="t('transcript.navigate')"
      />
      <VButton
        v-tooltip.name="t('transcript.closeAgents')"
        variant="ghost"
        size="compact"
        :aria-label="t('transcript.closeAgents')"
        icon
        @click="emit('close')"
      >
        <VIcon
          name="close"
          :size="16"
        />
      </VButton>
    </header>
    <ConversationAgents
      v-show="!shown"
      tabindex="-1"
      :branches="branches"
      :active="live && !shown"
      data-agents-list
      @child="open"
    />
    <TranscriptConversation
      v-for="step in trail"
      v-show="isShown(step)"
      :ref="(at) => (pages[step.key] = at as Page | null)"
      :key="step.key"
      :data-agent-shown="isShown(step)"
      :target="step.target"
      :active="active && isShown(step)"
      @child="deeper"
    />
  </section>
</template>

<style scoped>
.agents-pane {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  border-inline-start: 1px solid var(--color-rule);
}

.agents-head {
  --size-control-height: var(--size-control-target);

  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-height: var(--size-control-target);
  padding-inline: var(--space-5) var(--space-2);
}

.agents-title {
  flex: 1 1 0;
  min-width: 0;
  margin: 0;
  font: var(--font-name);
}

.agents-head > :first-child:not(.agents-title) {
  margin-inline-start: calc(-1 * var(--space-3));
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
