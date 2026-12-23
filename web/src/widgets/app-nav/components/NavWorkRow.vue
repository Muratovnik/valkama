<script setup lang="ts">
/**
 * One row of the live list, on one template for items and sessions: the sign of the state, the
 * title, and one line under it (`NavWorkLink`). The link covers the row under the controls.
 *
 * The row's actions, and a session's client glyph, lie over the end of the second line and come
 * up under the pointer and the keyboard (`reveal-over`), so they take no room from the title and
 * move no word. Where nothing can hover, and on a phone, they stand in room of their own at that
 * line's end, under the title. A pinned row's pin always stands, so its line keeps that room.
 *
 * Both the lead and the words belong to the link, so keyboard focus can show the state and
 * clipped text together. Pointer and focus hold a fading item until the reader leaves it.
 */
import { computed, onBeforeUnmount, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import NavWorkLink from '@/widgets/app-nav/components/NavWorkLink.vue'
import NavWorkOpen from '@/widgets/app-nav/components/NavWorkOpen.vue'
import NavWorkPin from '@/widgets/app-nav/components/NavWorkPin.vue'
import { useRowOpen } from '@/widgets/app-nav/composables/useRowOpen.ts'
import type { ItemEntry, LiveEntry } from '@/widgets/app-nav/utils/liveList.ts'
import {
  rowHidden,
  rowLine,
  rowSentence,
  rowStatus,
  rowTitle,
} from '@/widgets/app-nav/utils/liveWords.ts'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'
import { useSessionSignal } from '@/features/session-open/useSessionSignal.ts'

import { clientGlyph } from '@/entities/work-item/utils/facetExecutor.ts'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { signalWords } from '@/shared/lib/signalWords.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  current: boolean
  entry: LiveEntry
  /** Current work and long waits give the state in words under the title. */
  lines: 1 | 2
  /** Where an item's row leads; null for a session, and for a space no project binds. */
  route: PlatformRoute | null
  size: 'rail' | 'touch'
}>()

const emit = defineEmits<{ go: [route: PlatformRoute] }>()

const { d, t } = useI18n()
const stateName = useStateName()
const store = useLiveWorkStore()
const now = useMinuteClock()

const row = computed(() => (props.entry.kind === 'item' ? props.entry.row : null))
const session = computed(() => (props.entry.kind === 'session' ? props.entry.session : null))
const turns = computed(() => (store.stale ? undefined : store.frame?.turns))
/** The item's state as the owner has states named; a row carries its name alone. */
const words = {
  d,
  t,
  stateName: (item: ItemEntry['row']) => stateName({ name: item.state_name }),
  get turns() {
    return turns.value
  },
}

/** How many holds this row has on its item: a row folded away or closed with it lets go. */
const holds = shallowRef(0)
function hold(on: boolean) {
  holds.value += on ? 1 : -1
  if (row.value) store.hold(row.value.reference, on)
}
onBeforeUnmount(() => {
  for (; holds.value > 0; holds.value -= 1) if (row.value) store.hold(row.value.reference, false)
})

const muted = computed(() => {
  if (row.value === null) return false
  const { fading, is_terminal, pinned, state } = row.value
  return fading || state === 'quiet' || is_terminal || (state === null && pinned)
})
/** What the session is doing, while the frame still has the row. */
const status = computed(() =>
  store.stale || row.value?.fading ? null : rowStatus(props.entry, turns.value),
)
const turnComplete = computed(() => status.value === 'turnComplete')
const sign = computed(() => (status.value === 'turnComplete' ? 'waiting' : status.value))

const title = computed(() => rowTitle(t, props.entry, ' · '))
const spokenTitle = computed(() => rowTitle(t, props.entry))
const stale = computed(() => store.stale && !row.value?.fading && row.value?.state !== null)
const line = computed(() =>
  rowLine(words, props.entry, now.value, { lines: props.lines, stale: stale.value }),
)
const sentence = computed(() => rowSentence(words, props.entry, now.value, stale.value))
const hidden = computed(() =>
  stale.value ? t('liveWork.stale') : rowHidden(words, props.entry, now.value, props.lines),
)
/** The session at work, or the subagent, whose last sign of life the hint gives. */
const worker = computed(() => {
  if (props.size === 'touch' || status.value !== 'working') return null
  const executor = row.value?.executor ?? session.value?.executor
  const id = session.value?.session ?? executor?.session
  return id
    ? {
        session_id: id,
        agent_id: executor?.agent || undefined,
        client: executor?.family || undefined,
      }
    : null
})
/** Asked only under the pointer or focus: the words stand in the hint, and the list is long. */
const signal = useSessionSignal(
  useTemplateRef<HTMLElement>('rowElement'),
  () => worker.value ?? { session_id: '' },
  () => worker.value !== null && holds.value > 0,
)
/** The lead's hint beside the rail: what the row does not draw. None where nothing is left out. */
const stateHint = computed(() => {
  if (props.size === 'touch') return null
  const text = [hidden.value, signalWords(t, signal.value, now.value)].filter(Boolean).join('\n')
  return text ? { text } : null
})

const href = computed(() =>
  props.route === null ? undefined : serializePlatformRoute(props.route),
)
const touch = computed(() => props.size === 'touch')
// A fading row keeps its former group, but only a current row can still have a pin.
const pinned = computed(() => Boolean(row.value?.pinned && !row.value.fading))
const pinShown = computed(() => row.value !== null && (!touch.value || pinned.value))
/** The session behind an item, which «Open session» opens, while the frame has the row. */
const opens = computed(() => {
  const executor = row.value?.executor
  return executor?.session && !row.value?.fading ? { ...executor, session: executor.session } : null
})
/** A closed item on a phone has no sign, so its lead has nothing to hold: it goes. */
const leadless = computed(
  () => touch.value && row.value?.is_terminal === true && sign.value === null,
)
const two = computed(() => props.lines === 2)
/** A folded or pinned row of the phone's panel, on one line. */
const compact = computed(() => touch.value && !two.value)
const rowClass = computed(() => ({
  'current': props.current,
  'muted': muted.value,
  'pinned': pinned.value,
  'nav-row-two': two.value,
  'nav-row-compact': compact.value,
  'nav-row-touch': touch.value,
  'nav-row-leadless': leadless.value,
}))

const opener = useRowOpen()
const reader = useTranscriptOpening()
const readableSession = computed(
  () => session.value && reader.available(session.value.session, session.value.executor.family),
)
/** A session's row as the list's opener knows it. */
const linkLabel = computed(() =>
  readableSession.value ? t('transcript.readFor', { name: sentence.value }) : sentence.value,
)
const pressKey = computed(() => `session:${session.value?.session ?? ''}`)
/** The client a session's row names, by its glyph and in words. */
const client = computed(() => session.value && (session.value.executor.family || 'other'))
/** The row is a session on no item. */
const unattached = computed(() => client.value !== null)
/** The link's own: an item's address and whether it is on show, or a session's press. */
const link = computed(() =>
  row.value === null
    ? ({
        'tag': 'button',
        'aria-description': t(`workItem.facet.client.${client.value}`),
        'type': 'button',
        'aria-busy': opener.busy(pressKey.value) || undefined,
      } as const)
    : ({
        'tag': 'a',
        'href': href.value,
        'aria-current': props.current ? 'page' : undefined,
      } as const),
)

/** A session is a button. Only card links also handle middle presses. */
function press(event: MouseEvent) {
  if (session.value !== null) {
    if (event.type !== 'click') return
    const { executor, session: id } = session.value
    if (readableSession.value && reader.open) {
      const sessionTitle = session.value.title || session.value.folder
      reader.open({
        session_id: id,
        agent_id: executor.agent || undefined,
        ...(executor.family ? { client: executor.family } : {}),
        ...(sessionTitle ? { sessionTitle } : {}),
      })
      return
    }
    opener.press({
      key: pressKey.value,
      name: title.value,
      target: { kind: 'session', session: id, family: executor.family || undefined },
    })
    return
  }
  if (props.route && takeLinkPress(event)) emit('go', props.route)
}
</script>

<template>
  <!-- The pointer and focus on a row hold it while it fades; they are no input of its own. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <div
    ref="rowElement"
    class="nav-row reveal-row"
    :class="rowClass"
    @pointerenter="hold(true)"
    @pointerleave="hold(false)"
    @focusin="hold(true)"
    @focusout="hold(false)"
  >
    <NavWorkLink
      v-bind="link"
      class="nav-row-link"
      :aria-label="linkLabel"
      :compact="compact"
      :led="!leadless"
      :line="line"
      :session="unattached"
      :title="title"
      :wraps="two"
      @click="press"
      @auxclick="press"
    >
      <span
        v-if="!leadless"
        v-tooltip.detail="stateHint"
        class="nav-row-lead"
      >
        <span
          v-if="sign !== null"
          class="nav-row-sign"
          aria-hidden="true"
        >
          <SessionSign
            :sign="sign"
            :turn-complete="turnComplete"
          />
        </span>
      </span>
    </NavWorkLink>
    <div
      v-if="opens || pinShown || client"
      class="nav-row-actions"
      :class="{ 'reveal-over': !touch }"
    >
      <span
        v-if="!touch"
        class="nav-row-ground reveal"
      />
      <span
        v-if="client"
        class="nav-row-client"
        :class="{ reveal: !touch }"
      >
        <VIcon
          class="nav-row-glyph"
          :name="clientGlyph(client)"
          :size="14"
        />
      </span>
      <TranscriptAction
        v-if="opens"
        class="nav-transcript-action"
        :class="{ reveal: !touch }"
        :session="opens.session"
        :client="opens.family"
        :agent="opens.agent"
        :label="spokenTitle"
      />
      <NavWorkOpen
        v-if="row && opens"
        :class="{ reveal: !touch }"
        :executor="opens"
        :reference="row.reference"
        :title="row.title"
        :size="size"
      />
      <NavWorkPin
        v-if="row && pinShown"
        class="nav-row-pin"
        :pinned="pinned"
        :reference="row.reference"
        :size="size"
      />
    </div>
  </div>
</template>

<style scoped>
/* Two lines in three columns: the lead, the words, and at the second line's end the room the
   actions stand in, which is none while they lie over that line. */
.nav-row {
  --space-nav-row: var(--space-1);
  --nav-row-ground: var(--color-navigation);

  position: relative;
  display: grid;
  grid-template-rows: auto auto;
  grid-template-columns: var(--space-nav-lead) minmax(0, 1fr) auto;
  padding-inline-end: var(--space-1);
  color: var(--color-text-on-dark-muted);
  border-radius: var(--radius-control);

  &:hover {
    --nav-row-ground: var(--color-surface-hover);

    color: var(--color-text-on-dark);
    background: var(--nav-row-ground);
  }

  &.current {
    --nav-row-ground: var(--color-navigation-active);

    color: var(--color-text-on-dark);
    background: var(--nav-row-ground);
  }

  /* The link's words take the row's inks (`NavWorkLink`): a muted row's title is muted too. */
  &.muted {
    --nav-row-title-ink: var(--color-navigation-text-muted);
  }

  &.pinned {
    grid-template-columns: var(--space-nav-lead) minmax(0, 1fr) minmax(var(--space-6), auto);
  }

  @media (forced-colors: active) {
    --nav-row-ground: Canvas;
  }
}

.nav-row-compact {
  grid-template-rows: auto;
}

/* Both lines of its words run to the row's edge: at the rail's first width a state and its time
   stand whole there with a pixel to spare. Actions that stand in the line keep the row's inset. */
.nav-row-two {
  padding-inline-end: 0;

  &.nav-row-touch .nav-row-actions {
    margin-inline-end: var(--space-1);
  }
}

/* Taller than the line it stands on, so it reaches over the row's edge under it and as far into
   the title's line above: its middle is the line's, whatever its own height. */
.nav-row-actions {
  position: relative;
  z-index: 1;
  display: flex;
  grid-area: 2 / 3;
  align-self: center;
  margin-block-start: calc(-1 * var(--space-nav-row));

  .nav-row-compact & {
    grid-area: 1 / 3;
    margin-block-start: 0;
  }
}

/* The line's words end under the actions: the row's own ground, over the line alone, so it
   covers neither the title nor the keyboard's ring. */
.nav-row-ground {
  position: absolute;
  inset-block: var(--space-1);
  inset-inline: calc(-1 * var(--space-2)) var(--space-1);
  z-index: -1;
  background: var(--nav-row-ground);
  mask-image: linear-gradient(to right, transparent, black var(--space-2));
}

.nav-row-client {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  inline-size: var(--size-control-inline);
  block-size: var(--size-control-inline);
  color: var(--color-navigation-text-muted);
  pointer-events: none;
}

/* The sign stands in the icon's column of the panel's other rows, on the middle of the capitals
   of the title's first line (`--size-text-middle`). The lead paints over the link's box
   (`position: relative`), so the pointer reaches its hint, not the link under it. */
.nav-row-lead {
  position: relative;
  block-size: 1lh;
  padding-inline: var(--space-nav-inset) var(--space-nav-gap);
  text-align: center;
}

.nav-row-sign {
  display: inline-flex;
  vertical-align: calc(var(--size-text-middle) - 7px);
  pointer-events: none;
}

/* A compact row's words are trimmed to their capitals, so the middle of its box is theirs. */
.nav-row-compact .nav-row-lead {
  display: grid;
  place-items: center;
}

.nav-row-touch {
  --space-nav-row: var(--space-2);

  .nav-row-link {
    font: var(--font-name);
  }

  .nav-transcript-action {
    min-inline-size: var(--size-control-target);
    min-block-size: var(--size-control-target);
  }
}

/* The open row in the system's own pair. Taking the row out of the forced palette takes
   everything in it out too, so every ink in it and the sign are that pair's: a grey number
   or a CanvasText sign on Highlight is a pair no palette promises. The sign takes the ink of
   the lead it stands in, and the link's words take it through the row's inks. The lead stands
   in the link, whose ink a forced palette makes its link's: it keeps the palette's text, as the
   page's own words are. */
@media (forced-colors: active) {
  .nav-row-lead {
    color: CanvasText;
  }

  .nav-row.current {
    --nav-row-aside-ink: HighlightText;
    --nav-row-title-ink: HighlightText;

    color: HighlightText;
    background: Highlight;
    forced-color-adjust: none;

    .nav-row-lead,
    .nav-row-sign,
    .nav-row-pin {
      color: HighlightText;
    }

    .nav-row-pin:focus-visible,
    .nav-row-link:focus-visible::before {
      outline-color: HighlightText;
    }
  }
}
</style>

<style scoped src="@/shared/ui/reveal.css"></style>
