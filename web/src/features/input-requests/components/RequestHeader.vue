<script setup lang="ts">
/**
 * What a block of questions says about itself in the list of everything waiting, where nothing
 * around it does: whose task it is, its title, and the attempt and session that asked.
 *
 * The head stays at the top of the panel while any of its block is in view, on the block's own
 * ground, so a reader deep in a long block still sees which one it is and has what acts on the
 * whole block under the hand (`actions`, the comment on the block): at the end of its first
 * line, as an entry's icons end its head. It sticks inside its block and leaves with the block's
 * end, and the next block's head takes its place. What else sticks to the top of that panel
 * stands under it (`height`, which the block hands on as `--size-stuck-top`), and nothing it
 * covers keeps focus under it (`data-stuck-edge`). The attempt and the session stay behind in
 * the flow: they say who asked, which is read once, and two lines of ids made every block's
 * head that much taller. It stands where the panel keeps what sticks (`--size-stuck-top`).
 * The title scrolls past the number on a saved answer, over a refusal (`useStepAttention`), and
 * where the whole head would keep too much of a low panel for itself.
 *
 * The task's number is a link to it, drawn as a number is in any text, with the same card on
 * a pointer at rest, and it is the way to the task: a button for it in the foot said the same
 * again. It opens the very task the block came with rather than whatever a search finds by that
 * number, since two stores can hold the same key.
 *
 * The title names the block (`titleId`), which is what takes focus when the list moves on
 * to it: the title itself is words, and a ring round it stood as a capsule round one line.
 *
 * Where the listing says the question's space and project, the first line says them around the
 * number, «Field Notes · TASK-7 · Valkama»: the space the number belongs to before it, the
 * project after. Where it says neither, the space's name stands before the number.
 */
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import type { QuestionRecord } from '@/features/input-requests/utils/questionRecord.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { scrollBox } from '@/shared/lib/scrollBox.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import LineEnd from '@/shared/ui/LineEnd.vue'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'

const props = withDefaults(
  defineProps<{
    entry: InputRequestEntry
    /** The id of the title, which names the question it stands over. */
    titleId: string
    project?: QuestionRecord['project']
    saved?: boolean
    space?: QuestionRecord['space']
  }>(),
  { project: null, space: null },
)
const emit = defineEmits<{ select: [target: PlanningTarget] }>()
const { t } = useI18n()
const head = ref<HTMLElement | null>(null)
/** How much of the panel's top the head covers while it sticks, its ground included. */
const { height } = useElementSize(head, undefined, { box: 'border-box' })
const { height: referenceHeight } = useElementSize(useTemplateRef('referenceLine'), undefined, {
  box: 'border-box',
})
/**
 * The most of its panel a head keeps while the block scrolls under it: two lines of title on a
 * phone's height and three on a desktop's. At two fifths a title of three lines stayed on a phone,
 * under three lines of the shell and the section, and left the question 500 of its 844px.
 */
const HEAD_SHARE = 1 / 6
const panel = shallowRef<HTMLElement | null>(null)
onMounted(() => (panel.value = scrollBox(head.value) as HTMLElement | null))
const { height: panelHeight } = useElementSize(panel)
const releasesTitle = computed(
  () => props.saved || (panelHeight.value > 0 && height.value > panelHeight.value * HEAD_SHARE),
)
const titleHeight = computed(() => ({
  '--step-title-height': `${Math.max(0, height.value - referenceHeight.value)}px`,
}))
const request = computed(() => props.entry.request)
/**
 * What stands before the number and after it: the space and the project where the listing names
 * them; otherwise the space's name, which a space this workstation does not list leaves out, as
 * its key already begins the number.
 */
const spaces = useSpaceNames()
const place = computed(() => {
  if (props.space || props.project)
    return {
      before: props.space ? `${props.space.name} ·` : '',
      after: props.project ? `· ${props.project.title}` : '',
    }
  const space = props.entry.target.space_ref
  const name = spaceName(spaces.value, space)
  const bare = name === space.space_key && request.value.reference.startsWith(`${name}-`)
  return { before: bare ? '' : `${name} ·`, after: '' }
})
provideReferenceLinks((reference, parent) => {
  if (reference.kind !== 'work-item' || reference.value !== request.value.reference)
    return parent(reference)
  return {
    ...(parent(reference) ?? { title: t('textLinks.openItem', { reference: reference.value }) }),
    // The card's own route, not the number's short address: that one is found by a search.
    href: serializePlatformRoute(planningTargetRoute(props.entry.target)),
    open: () => emit('select', props.entry.target),
  }
})
defineExpose({ height })
</script>

<template>
  <header
    ref="head"
    class="request-header"
    data-stuck-edge="start"
    :class="{ 'releases-title': releasesTitle }"
    :style="titleHeight"
  >
    <div
      ref="referenceLine"
      class="request-header-line"
    >
      <p class="request-context">
        {{ place.before }}
        <RichText
          :source="request.reference"
          inline
        />
        {{ place.after }}
      </p>
      <LineEnd class="request-header-actions"><slot name="actions" /></LineEnd>
    </div>
    <SectionHeading
      :id="titleId"
      class="request-title"
      as="h3"
      ><span v-work-item-title="request.title"
    /></SectionHeading>
  </header>
  <div
    v-if="request.execution_id || request.session_id"
    class="request-asker"
  >
    <p
      v-if="request.execution_id"
      class="request-fact"
    >
      {{ t('requests.execution', { id: request.execution_id }) }}
    </p>
    <p
      v-if="request.session_id"
      class="request-fact request-session"
    >
      <SessionLink :session="request.session_id" />
    </p>
  </div>
</template>

<style scoped>
/* Over the block's own inset (`--request-sheet-inset`) to its edges, so that what passes under
   it is covered to the sheet's sides and its words stay where they stood. Its foot is the gap
   the block keeps between its rows, carried with it as ground. */
.request-header {
  --step-title-height: 0px;
  --step-title-scroll: 0px;

  position: sticky;
  inset-block-start: calc(var(--size-stuck-top, 0px) - var(--step-title-scroll));
  z-index: 2;
  display: grid;
  min-width: 0;
  margin-block: calc(-1 * var(--request-sheet-inset)) calc(-1 * var(--space-3));
  margin-inline: calc(-1 * var(--request-sheet-inset));
  background: var(--color-surface-sheet);

  /* A forced palette clears that ground, and with it the edge of what stays put. */
  @media (forced-colors: active) {
    outline: 1px solid CanvasText;
  }

  &.releases-title {
    --step-title-scroll: var(--step-title-height);
  }
}

.request-header,
.request-header-line {
  border-start-start-radius: var(--radius-card);
  border-start-end-radius: var(--radius-card);
}

/* Keep the reference above the title even when a short panel lets the title scroll away. */
.request-header-line {
  position: sticky;
  inset-block-start: var(--size-stuck-top, 0);
  display: flex;
  gap: var(--space-2);
  align-items: first baseline;
  min-width: 0;
  padding: calc(var(--request-sheet-inset));
  padding-block-end: var(--space-2);
  font: var(--font-detail);
  background: inherit;
}

/* The comment on the block stands on the axis of the ones on its questions under it
   (`RequestField`). */
.request-header-actions {
  position: relative;
  inset-inline-end: calc(
    var(--space-half) + (var(--size-control-height) - var(--size-control-inline)) / 2
  );

  &:empty {
    display: none;
  }
}

/* The question is the object the section holds open, so its title is the screen's name. */
.request-header > .request-title {
  margin-block-end: var(--space-2);
  margin-inline: calc(var(--request-sheet-inset));
  font: var(--font-title);
  overflow-wrap: anywhere;
}

.request-asker {
  display: grid;
  gap: var(--space-1);
}

.request-context,
.request-fact {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.request-session {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.request-context {
  flex: 1 1 0;
  min-width: 0;
}
</style>
