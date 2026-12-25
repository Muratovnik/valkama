<script setup lang="ts">
/**
 * One conversation of the left panel: the sign of what it does, its name, and under it one line
 * with the state, how long and the task it works on (`conversationLine`). The name opens the
 * conversation and its press covers the row; the number is a link of its own, to the task.
 *
 * What else can be done stands in one menu at the row's end, which comes up under the pointer and
 * the keyboard: every task it holds, the client it ran in, and the pin. A pin is a task's, which
 * the server keeps, so a conversation on no task has none.
 *
 * A row the frame dropped stays where it stood, muted, while the pointer or focus is on it.
 *
 * Contract hooks: the row is `data-nav-conversation` with its key, and `data-part` names its
 * `name` (what a press opens), the `title` in it, the `line` under it and the `task` linked there.
 */
import { computed, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NavTarget } from '@/widgets/app-nav/composables/useNavSpaces.ts'
import type { Conversation } from '@/widgets/app-nav/utils/conversations.ts'
import {
  conversationLine,
  conversationSentence,
  conversationSign,
} from '@/widgets/app-nav/utils/conversationWords.ts'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'
import { useOpenPress } from '@/features/session-open/openPress.ts'

import { clientGlyph } from '@/entities/work-item/utils/facetExecutor.ts'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import type { SessionFamily } from '@/shared/lib/settings.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import AwaitedName from '@/shared/ui/AwaitedName.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  /** It is the page on show: the conversation, or the card of a task no session is behind. */
  current: boolean
  name: string
  /** Its name is being read, and what stands for it is not shown: `late` once that has lasted. */
  naming: boolean | 'late'
  row: Conversation
  /** The reader has opened it since its last turn ended. */
  seen: boolean
  target: NavTarget
  touch: boolean
}>()
const emit = defineEmits<{ go: [route: PlatformRoute]; read: [] }>()

const { d, t } = useI18n()
const store = useLiveWorkStore()
const now = useMinuteClock()
const say = useOpenNotice()
const nameState = useStateName()
const words = {
  d,
  t,
  stateName: (task: Conversation['tasks'][number]) => nameState({ name: task.state_name }),
}

const reading = computed(() => ({ now: now.value, seen: props.seen, stale: store.stale }))
const line = computed(() => conversationLine(words, props.row, reading.value))
const sign = computed(() => conversationSign(props.row, reading.value))
const sentence = computed(() => conversationSentence(words, props.row, reading.value))
const answered = computed(() => props.row.state === 'turnComplete')
const muted = computed(() => ['ended', 'idle', 'past', 'quiet'].includes(props.row.state))
/** Every task it holds, a line each, for the number that names the first of several. */
const tasksHint = computed(() =>
  props.row.tasks.map(({ reference, title }) => `${reference} ${title}`).join('\n'),
)

const routeOf = (reference: string) => props.target({ key: props.row.spaceKey, reference })
const taskRoute = computed(() => (line.value.task ? routeOf(line.value.task) : null))
const taskHref = computed(() =>
  taskRoute.value === null ? undefined : serializePlatformRoute(taskRoute.value),
)
function openTask(event: MouseEvent) {
  if (taskRoute.value && takeLinkPress(event)) emit('go', taskRoute.value)
}
/** A conversation is a press; a task on its own is a link to its card. */
const link = computed(() => {
  const mark = props.current ? ('page' as const) : undefined
  return props.row.session === null
    ? ({ 'tag': 'a', 'href': taskHref.value, 'aria-current': mark } as const)
    : ({ 'tag': 'button', 'type': 'button', 'aria-current': mark } as const)
})
function press(event: MouseEvent) {
  if (props.row.session === null) openTask(event)
  else if (event.type === 'click') emit('read')
}

const client = computed(() => props.row.client || 'other')
const { press: openInClient } = useOpenPress(
  () => ({
    kind: 'session',
    session: props.row.session ?? '',
    family: (props.row.client || undefined) as SessionFamily | undefined,
  }),
  () => props.name,
)
async function pin(references: readonly string[], on: boolean) {
  try {
    for (const reference of references) await store.pin(reference, on)
  } catch {
    say(t('liveWork.pinFailed'), 'refused')
  }
}
/** As many of its tasks as a menu holds at a glance, the latest; the session's card has all. */
const TASKS = 10
const entries = computed<MenuEntry[]>(() => {
  const { pinned, session, state, tasks } = props.row
  const cards: MenuEntry[] = []
  for (const { reference, title } of session === null ? [] : tasks.slice(0, TASKS)) {
    const route = routeOf(reference)
    if (!route) continue
    cards.push({
      key: reference,
      kind: 'action',
      icon: 'card',
      label: `${reference} ${title}`,
      oneLine: true,
      select: () => emit('go', route),
    })
  }
  const clientName = t(`workItem.facet.client.${client.value}`)
  const opens: MenuEntry[] = session
    ? [
        {
          key: 'client',
          kind: 'action',
          icon: clientGlyph(client.value),
          label: t('liveWork.openIn', { client: clientName }),
          opens: true,
          select: () => void openInClient(),
        },
      ]
    : []
  const held = pinned.map(({ reference }) => reference)
  const pins: MenuEntry[] =
    tasks.length && state !== 'ended'
      ? [
          {
            key: 'pin',
            kind: 'action',
            icon: 'pin',
            label: t(held.length ? 'liveWork.unpin' : 'liveWork.pin'),
            select: () => void (held.length ? pin(held, false) : pin([tasks[0].reference], true)),
          },
        ]
      : []
  return [...opens, ...pins, ...cards]
})
const menuSize = computed(() => (props.touch ? 'default' : 'inline'))

/** The tasks this row holds on the page while the pointer or focus is on it. */
const holds: string[][] = []
function hold() {
  const references = props.row.tasks.map(({ reference }) => reference)
  holds.push(references)
  for (const reference of references) store.hold(reference, true)
}
function release() {
  for (const reference of holds.pop() ?? []) store.hold(reference, false)
}
onBeforeUnmount(() => {
  while (holds.length) release()
})
</script>

<template>
  <!-- The pointer and focus on a row hold it while it fades; they are no input of its own. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <div
    class="conversation-row reveal-row"
    :class="{ current, muted, touch }"
    :data-nav-conversation="row.key"
    @pointerenter="hold"
    @pointerleave="release"
    @focusin="hold"
    @focusout="release"
  >
    <span class="row-lead">
      <SessionSign
        v-if="sign"
        :sign="sign"
        :turn-complete="answered"
      />
    </span>
    <component
      :is="link.tag"
      v-bind="link"
      class="row-name"
      data-part="name"
      :aria-description="sentence"
      @click="press"
      @auxclick="press"
    >
      <span
        v-tooltip.clipped="name"
        class="row-title one-line"
        data-part="title"
        ><AwaitedName :waiting="naming">{{ name }}</AwaitedName></span
      >
    </component>
    <span
      class="row-line"
      data-part="line"
    >
      <span
        v-if="line.state"
        v-tooltip.clipped="line.state"
        class="row-state one-line"
        aria-hidden="true"
        >{{ line.state }}</span
      >
      <span
        v-if="line.span"
        class="row-fact"
        aria-hidden="true"
        >{{ line.span }}</span
      >
      <a
        v-if="line.task && row.session && !touch"
        v-tooltip.detail="tasksHint"
        class="row-fact row-task"
        data-part="task"
        tabindex="-1"
        :href="taskHref"
        @click="openTask"
        @auxclick="openTask"
        >{{ line.task }}</a
      >
      <span
        v-else-if="line.task"
        class="row-fact"
        aria-hidden="true"
        >{{ line.task }}</span
      >
      <span
        v-if="line.more"
        class="row-more"
        aria-hidden="true"
        >+{{ line.more }}</span
      >
      <span
        v-if="line.agents"
        class="row-mark"
        aria-hidden="true"
        ><VIcon
          name="agent"
          :size="12"
        />{{ line.agents }}</span
      >
      <VIcon
        v-if="row.pinned.length"
        class="row-mark"
        name="pin"
        :size="12"
      />
      <span
        v-if="line.place"
        v-tooltip.clipped="line.place"
        class="row-place one-line"
        aria-hidden="true"
        >{{ line.place }}</span
      >
    </span>
    <div
      v-if="entries.length"
      class="row-menu"
      :class="{ 'reveal reveal-over': !touch }"
    >
      <VMenu
        :entries="entries"
        :label="t('liveWork.rowActions')"
        :size="menuSize"
      />
    </div>
  </div>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
/* A sign, and the words in two lines with the whole row to themselves: the menu lies over the end
   of the second as it comes up, on the row's own ground. Under a finger it stands beside them. */
.conversation-row {
  --row-ground: var(--color-navigation);

  position: relative;
  display: grid;
  grid-template-columns: var(--space-nav-lead) minmax(0, 1fr) auto;
  align-items: center;
  padding-block: var(--space-1);
  padding-inline-end: var(--space-1);
  color: var(--color-text-on-dark);
  background: var(--row-ground);
  border-radius: var(--radius-control);

  &:hover {
    --row-ground: var(--color-navigation-raised);
  }

  &.current {
    --row-ground: var(--color-navigation-active);
  }

  &.muted {
    color: var(--color-navigation-text-muted);
  }

  &.touch {
    min-height: calc(var(--size-control-target) + var(--space-3));
  }

  @media (forced-colors: active) {
    &.current {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;
    }
  }
}

/* The sign stands in the column of the panel's icons, on the first line's middle. */
.row-lead {
  display: grid;
  grid-area: 1 / 1;
  justify-items: center;
  padding-inline: var(--space-nav-inset) var(--space-nav-gap);
}

.row-name {
  grid-area: 1 / 2;
  min-width: 0;
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: inherit;
  font: var(--font-name);
  text-align: start;
  text-decoration: none;
  background: none;
  cursor: pointer;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-control);
  }

  /* The ring is the row's, so the row and not the name alone comes into sight with it. */
  &:focus-visible {
    outline: none;
    scroll-margin-block: var(--space-1) var(--space-6);

    &::before {
      outline: var(--size-focus-ring) solid var(--color-focus-ring);
      outline-offset: calc(-1 * var(--size-focus-ring));
    }
  }
}

.row-title {
  position: relative;
  display: block;
}

/* One line of facts, the first of them first: one that does not fit goes to a second line out of
   sight, whole, rather than being cut to a letter. The gap before that line is the height of this
   one: with none its words showed their tops here. The row's menu and its sentence keep them. */
.row-line {
  display: flex;
  flex-wrap: wrap;
  grid-area: 2 / 2;
  gap: var(--space-5) var(--space-2);
  align-items: center;
  min-width: 0;
  block-size: var(--space-5);
  color: var(--color-navigation-text-muted);
  font: var(--font-line);
  white-space: nowrap;
  overflow: clip;

  /* The focus ring of the number stands outside its letters. */
  overflow-clip-margin: var(--space-1);

  .current & {
    @media (forced-colors: active) {
      color: HighlightText;
    }
  }
}

.row-state {
  position: relative;
  flex: 0 1 auto;
}

/* The place takes what the line has left, and leaves it only where that is next to nothing. */
.row-place {
  position: relative;
  flex: 1 1 var(--space-12);
  min-width: 0;
}

.row-fact,
.row-more,
.row-mark {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.row-task {
  position: relative;
  color: inherit;
  text-decoration: none;

  &:hover {
    color: var(--color-text-on-dark);
    text-decoration: underline;
  }
}

/* The rest of the tasks belong to the number they follow. */
.row-more {
  margin-inline-start: calc(-1 * var(--space-1));
}

.row-mark {
  display: inline-flex;
  gap: var(--space-half);
  align-items: center;
}

/* Two pixels lower than its line, clear of the letters over it and of the ring under it. Out of
   the flow, a side with no line named goes to the row's edge, so all four are. */
.row-menu {
  inset-block-end: calc(-1 * var(--space-half));
  display: flex;
  grid-area: 2 / 2 / 3 / 3;
  background: var(--row-ground);
  border-radius: var(--radius-control);

  .touch & {
    position: relative;
    inset-block-end: 0;
    grid-area: 1 / 3 / 3 / 4;
  }
}
</style>
