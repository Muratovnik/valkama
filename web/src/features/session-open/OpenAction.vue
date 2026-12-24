<script setup lang="ts">
/**
 * The one button that opens a session in its own client: on a conversation's card in words
 * (`SessionCard`), in a reader's head as the glyph of the place. It says where the session opens
 * before it is pressed, `openView` deciding what; a session that nothing can open is no button,
 * and says why: whole where there is room for words, behind an «i» in a head. A press carries the plan out: one action runs at once, and a plan that takes more
 * or leads with an explanation goes on in the window's one panel (`openPress`). What came of it
 * is said in the shell's status region.
 *
 * The button keeps focus while it works, so it is marked busy rather than disabled and a second
 * press is not taken; once it has answered it can be pressed again.
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { appCall, currentSettings } from '@/features/session-open/openPlan.ts'
import type { OpenTarget } from '@/features/session-open/openPlan.ts'
import { useOpenPress } from '@/features/session-open/openPress.ts'
import { previewOpen, sessionNews } from '@/features/session-open/openPreview.ts'
import { openCaption, openView } from '@/features/session-open/openView.ts'

import type { OpenPlan } from '@/shared/api/openPlanModel.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import type { SessionFamily } from '@/shared/lib/settings.ts'
import ControlIcon from '@/shared/ui/ControlIcon.vue'
import InfoTip from '@/shared/ui/InfoTip.vue'
import { placeIcon } from '@/shared/ui/placeIcon.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    session: string
    /** What it opens where that is not the session named beside it: a subagent's parent. */
    action?: string
    /** Whose settings cover it, where the caller knows; the plan says it otherwise. */
    family?: SessionFamily
    /** The glyph alone, for a head with no room for words. */
    icon?: boolean
    size?: 'compact' | 'inline'
  }>(),
  { action: undefined, family: undefined, size: 'inline' },
)

const { t } = useI18n()
const { nameOf } = useSessionNames()
const target = computed<OpenTarget>(() => ({
  kind: 'session',
  session: props.session,
  family: props.family,
}))
const settings = computed(() => currentSettings())

/** The plan as the server last answered it; a refused press on any button of the session asks again. */
const plan = shallowRef<OpenPlan | null>(null)
let latest = 0
watch(
  () => props.session,
  () => {
    plan.value = null
  },
)
watch(
  () =>
    JSON.stringify([
      props.session,
      props.family,
      settings.value.sessions,
      sessionNews(props.session),
    ]),
  async () => {
    latest += 1
    const mine = latest
    const answer = await previewOpen(target.value)
    if (mine === latest) plan.value = answer
  },
  { immediate: true },
)

const view = computed(() =>
  openView(t, {
    opening: props.family ? settings.value.sessions[props.family] : null,
    plan: plan.value,
  }),
)
/** In a browser a command can only be handed over, to be run where the session is. */
const copies = computed(
  () =>
    !appCall() &&
    (view.value.place === 'custom' ||
      (plan.value?.steps.length === 1 && plan.value.steps[0]?.kind === 'copy')),
)
const caption = computed(() =>
  copies.value ? t('open.action.copy') : openCaption(t, view.value, props.action),
)
/** What the words do not say: why it opens there, and that it runs. */
const description = computed(() =>
  copies.value ? '' : [view.value.state, view.value.hint].filter(Boolean).join('\n'),
)
/** A glyph is named first; words on the button leave the hint to why it opens there. */
const hint = computed(() =>
  props.icon ? { text: caption.value, note: view.value.hint } : { text: view.value.hint },
)
/** Words on the button name it; a glyph is named by them. */
const glyphName = computed(() => (props.icon ? caption.value : undefined))
const place = computed(() =>
  view.value.running || copies.value ? null : placeIcon(view.value.place),
)
const glyph = computed(() => {
  if (view.value.running) return 'info'
  return copies.value ? 'copy' : 'external-link'
})
const variant = computed(() => (props.icon ? 'ghost' : 'text'))
// Only the reader offers a single icon that can stay next to a narrow header's title.
const inlineHeader = computed(() => props.icon || undefined)

const { busy, press } = useOpenPress(
  () => target.value,
  () => nameOf(props.session) || t('session.plain'),
)
/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => busy.value || undefined)

/**
 * A press that finds the session cannot be opened turns this button into words that
 * stand, and the button it took focus with leaves the page. Focus stays here: on why it
 * opens nothing now, or the way to it, which is what the press found out.
 */
const root = useTemplateRef<HTMLElement>('root')
const reason = useTemplateRef<HTMLElement>('reason')
watch(
  () => view.value.pressable,
  async (pressable, was) => {
    const held = root.value?.contains(document.activeElement) ?? false
    if (pressable || !was || !held) return
    await nextTick()
    moveFocus(root.value?.querySelector<HTMLElement>('.info-tip-trigger') ?? reason.value)
  },
)
</script>

<template>
  <span
    ref="root"
    class="open-action-root"
  >
    <VButton
      v-if="view.pressable"
      v-tooltip.detail="hint"
      class="open-action"
      :icon="icon"
      :data-header-inline="inlineHeader"
      :variant="variant"
      :size="size"
      :flush="!icon"
      :aria-label="glyphName"
      :aria-description="description"
      :aria-busy="busyMark"
      @click="press"
    >
      <ControlIcon
        v-if="place"
        :name="place"
        :size="16"
      />
      <VIcon
        v-else
        :name="glyph"
        :size="16"
      />
      <template v-if="!icon">{{ caption }}</template>
    </VButton>
    <span
      v-else-if="!icon"
      ref="reason"
      class="open-action-still"
      tabindex="-1"
      >{{ view.hint }}</span
    >
    <!-- The words stand with no hint: the why is a control of its own beside them. -->
    <span
      v-else
      class="open-action-still"
      >{{ view.text
      }}<InfoTip
        class="open-action-tip"
        :label="view.hint"
      >
        {{ view.hint }}
      </InfoTip>
    </span>
  </span>
</template>

<style scoped>
.open-action-root {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}

/* An action's words are never cut; on a narrow card they take several lines. */
.open-action:not(.icon-only) {
  max-width: 100%;
  text-align: start;
  overflow-wrap: anywhere;
  white-space: normal;
}

/* Nothing to press, so the reason stands as text, and the why after its last word wherever
   the words break. */
.open-action-still {
  min-width: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* Off the last word, so the target's edge, which a forced palette draws, never touches a
   letter; its own inset makes the rest of the room before the glyph. */
.open-action-tip {
  margin-inline-start: var(--space-1);
}
</style>
