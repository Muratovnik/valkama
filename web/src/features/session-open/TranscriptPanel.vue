<script setup lang="ts">
import { computed, nextTick, shallowReactive, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'
import TranscriptInlineFrame from '@/features/session-open/TranscriptInlineFrame.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { sessionStart } from '@/shared/lib/actor.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import { DIALOG_ROOM_BESIDE_DOCUMENT } from '@/shared/lib/shellLayout.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import type { OverlayPaneNames, PaneFit } from '@/shared/ui/overlayPanes.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'
const props = withDefaults(
  defineProps<{
    target: TranscriptSelection
    active?: boolean
    inline?: boolean
    pane?: OverlayPaneNames | null
  }>(),
  {
    active: true,
  },
)
const emit = defineEmits<{
  'close': []
  /** What the session behind `target` goes by, once its journal was read, and when it changes. */
  'named': [name: string]
  'pane-close': []
  'pane-fit': [fit: PaneFit | null]
}>()
const { t } = useI18n()
const frame = computed(() => (props.inline ? TranscriptInlineFrame : DialogFrame))
const heading = computed(() => ({ title: t('transcript.title') }))
const trail = shallowRef([props.target])
const activePage = (index: number) => index === trail.value.length - 1
const selected = computed(() => trail.value.at(-1) ?? props.target)
const context = computed(() => {
  const { client, session_id, agent_id } = selected.value
  const label = session_id === props.target.session_id ? props.target.sessionLabel : undefined
  return [client, props.inline ? session_id : (label ?? sessionStart(session_id)), agent_id]
    .filter(Boolean)
    .join(' · ')
})
const copyDetail = computed(() => (props.inline ? context.value : undefined))
const actionLabel = computed(() => (selected.value.agent_id ? t('open.action.parent') : undefined))
const family = computed(() => {
  const { client } = selected.value
  return client ? sessionFamilyOf(client) : undefined
})
const panel = useTemplateRef<HTMLElement>('panel')
type Conversation = InstanceType<typeof TranscriptConversation>
const pages = shallowReactive<Record<number, Conversation | null>>({})
const path = computed(() =>
  trail.value.map((at, index) => {
    if (!index) return (at.agent_id && at.sessionTitle) || t('transcript.history')
    const name = pages[index - 1]?.labelFor(at)
    return (
      name || [t('transcript.subagent'), sessionStart(at.agent_id ?? at.session_id)].join(' · ')
    )
  }),
)
const jumps = computed(() => (props.active ? (pages[trail.value.length - 1]?.jumps ?? []) : []))
const triggers: (HTMLElement | null)[] = []
watch(
  () => props.target,
  (target) => {
    trail.value = [target]
    triggers.length = 0
  },
)
function same(a: TranscriptTarget, b: TranscriptTarget) {
  return (
    a.session_id === b.session_id &&
    a.agent_id === b.agent_id &&
    a.via === b.via &&
    (!a.client || !b.client || a.client === b.client)
  )
}
async function go(target: TranscriptTarget, trigger: HTMLElement) {
  const prior = trail.value.findIndex((row) => same(target, row))
  if (prior >= 0) {
    await back(prior)
    return
  }
  triggers.push(trigger)
  trail.value = [...trail.value, target]
  await nextTick()
  if (!props.active) return
  moveFocus(
    panel.value?.querySelector<HTMLElement>('[data-transcript-active="true"] [role="region"]'),
  )
}
async function back(index: number) {
  const trigger = triggers[index]
  trail.value = trail.value.slice(0, index + 1)
  triggers.splice(index)
  await nextTick()
  // A hidden page can reflow. Let focus reveal an offscreen trigger without moving a visible one.
  if (props.active && trigger?.isConnected) moveFocus(trigger)
}
</script>
<template>
  <component
    :is="frame"
    :open="true"
    v-bind="heading"
    :context="context"
    :close-label="t('drawer.close')"
    :pane="pane"
    :pane-room="DIALOG_ROOM_BESIDE_DOCUMENT"
    reader
    single-line-title
    @pane-close="emit('pane-close')"
    @pane-fit="(fit: PaneFit | null) => emit('pane-fit', fit)"
    @close="emit('close')"
  >
    <template #pane><slot name="pane" /></template>
    <template
      v-if="inline && trail.length > 1"
      #start
    >
      <VButton
        v-tooltip.name="t('transcript.parent')"
        class="conversation-back"
        variant="ghost"
        size="compact"
        :aria-label="t('transcript.parent')"
        icon
        @click="back(trail.length - 2)"
        ><VIcon
          name="arrow-left"
          :size="16"
      /></VButton>
    </template>
    <template #actions>
      <slot name="reader-actions" />
      <slot
        v-if="trail.length === 1"
        name="actions"
      />
      <SessionCopy
        size="compact"
        :session="selected.session_id"
        :detail="copyDetail"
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
        variant="ghost"
        :action="actionLabel"
        :session="selected.session_id"
        :family="family"
        :transcript="false"
        destination
      />
    </template>
    <div
      ref="panel"
      class="transcript-pages"
      :class="{ 'dialog-pages': !inline }"
    >
      <nav
        v-if="path.length > 1 || (target.agent_id && target.sessionTitle)"
        class="transcript-path"
        :aria-label="t('transcript.branchPath')"
      >
        <template
          v-for="(label, index) in path"
          :key="index"
        >
          <VIcon
            v-if="index"
            name="chevron-right"
            :size="16"
          />
          <span
            v-if="activePage(index)"
            v-tooltip.clipped="label"
            class="current-branch one-line"
            aria-current="page"
            >{{ label }}</span
          >
          <VButton
            v-else
            size="compact"
            variant="text"
            class="parent-branch"
            @click="back(index)"
            ><span
              v-tooltip.clipped="label"
              class="one-line"
              >{{ label }}</span
            ></VButton
          >
        </template>
      </nav>
      <TranscriptConversation
        v-for="(at, index) in trail"
        v-show="activePage(index)"
        :ref="(page) => (pages[index] = page as Conversation | null)"
        :key="index"
        class="transcript-page"
        :data-transcript-active="activePage(index)"
        :target="at"
        :active="active && activePage(index)"
        @child="go"
        @named="(name) => !index && emit('named', name)"
      />
    </div>
    <template
      v-if="!inline && trail.length > 1"
      #footer
    >
      <VButton
        variant="text"
        size="compact"
        @click="back(trail.length - 2)"
        >{{ t('transcript.parent') }}</VButton
      >
    </template>
  </component>
</template>
<style scoped>
.conversation-back {
  margin-inline-end: auto;
}

.transcript-pages {
  --space-transcript-inset: max(var(--space-3), calc((100cqi - var(--size-reading-column)) / 2));

  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
}

.transcript-page {
  grid-row: 2;
}

.transcript-path {
  position: relative;
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  padding-inline: var(--space-transcript-inset);
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow: auto;
}

.parent-branch {
  flex: 0 0 auto;
  max-width: 30ch;
}

.current-branch {
  flex: 0 0 auto;
  max-width: 36ch;
  color: var(--color-text);
  font: var(--font-name);
}

.dialog-pages {
  margin: calc(-1 * var(--space-dialog-inset));
}
</style>
