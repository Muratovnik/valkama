<script setup lang="ts">
/**
 * The one button that opens a session, wherever a card or a dialog offers it. It says
 * where the session opens before it is pressed, `openView` deciding what; a session
 * that nothing can open is no button, and says why. A press carries the plan out: one
 * action runs at once, and a plan that takes more or leads with an explanation opens
 * `OpenPanel`, as does an app that answers with a next step. What came of it is said
 * in the shell's status region.
 *
 * A readable name and id lead to the same conversation. The separate launch control
 * follows the client plan, even when the owner cannot open the transcript locally.
 * The client's mark, its registration and a setting that chose the place stand after the name
 * as glyphs, each named by its words and saying them under the pointer: as words they made
 * a second run of text in another ink and weight beside the name. Whose is the client's sign,
 * as a tile draws the executor; where a press opens it is what the press does, so the hint and
 * the name say the place. A holder's name takes the
 * weight of the words round it, so it reads as a value of its line rather than as a label of
 * its own. Where nothing can be pressed, the words stand, since they are the reason.
 *
 * The button keeps focus while it works, so it is marked busy rather than disabled and
 * a second press is not taken; once it has answered it can be pressed again.
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { reportMissingPlace } from '@/features/session-open/missingPlaces.ts'
import OpenPanel from '@/features/session-open/OpenPanel.vue'
import { appCall, currentSettings } from '@/features/session-open/openPlan.ts'
import type { OpenTarget } from '@/features/session-open/openPlan.ts'
import { useOpenPress } from '@/features/session-open/openPress.ts'
import { previewOpen, sessionNews } from '@/features/session-open/openPreview.ts'
import {
  openMarks,
  openName,
  openTip,
  openView,
  openWords,
} from '@/features/session-open/openView.ts'
import SessionActivity from '@/features/session-open/SessionActivity.vue'
import SessionSignal from '@/features/session-open/SessionSignal.vue'
import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import type { Executor } from '@/shared/api/executorModel.ts'
import type { OpenPlan } from '@/shared/api/openPlanModel.ts'
import { sessionName, sessionStart } from '@/shared/lib/actor.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import type { SessionFamily } from '@/shared/lib/settings.ts'
import ControlIcon from '@/shared/ui/ControlIcon.vue'
import InfoTip from '@/shared/ui/InfoTip.vue'
import { placeIcon } from '@/shared/ui/placeIcon.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    session: string
    /** What the button says of itself where it names no holder: «Открыть сессию». */
    action?: string
    /** Show the parent session’s own turn on a current holder or an Agents group. */
    activity?: boolean
    /** The holder's name without its id when that id opens the conversation separately. */
    actor?: string
    /** In a reader the icon's accessible name and tooltip identify its destination. */
    destination?: boolean
    /** Another line for a screen reader's description: what this holder is to the item. */
    detail?: string
    /** What the card's read says of it; a surface whose read does not waits for the plan. */
    executor?: Executor | null
    /** Whose settings cover it, where the caller knows and the executor does not say. */
    family?: SessionFamily
    hideCopy?: boolean
    /** The holder it opens, as the surface prints holders. */
    name?: string
    /** A list may need more than the usual start to distinguish its sessions. */
    sessionLabel?: string
    /** Say when its holder last gave a sign, the executor's subagent where it names one. */
    signal?: boolean
    size?: 'compact' | 'default' | 'inline'
    transcript?: boolean
    variant?: 'ghost' | 'primary' | 'text'
  }>(),
  {
    transcript: true,
    action: undefined,
    detail: '',
    executor: null,
    family: undefined,
    name: undefined,
    size: 'inline',
    variant: 'ghost',
  },
)

const emit = defineEmits<{ opened: [] }>()
const { t } = useI18n()

const family = computed<SessionFamily | undefined>(
  () => props.family ?? (props.executor?.family || undefined),
)
const target = computed<OpenTarget>(() => ({
  kind: 'session',
  session: props.session,
  family: family.value,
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
      family.value,
      settings.value.sessions,
      props.executor?.state,
      props.executor?.opened_in,
      props.executor?.opened_host,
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
    executor: props.executor,
    opening: family.value ? settings.value.sessions[family.value] : null,
    plan: plan.value,
  }),
)
const reader = useTranscriptOpening()
/** Whose session it is, as the plan names the client once the caller does not. */
const client = computed(() => family.value ?? (plan.value?.client || undefined))
const shortId = computed(() => {
  if (!props.transcript || !reader.available(props.session, client.value)) return ''
  if (!props.name) return ''
  return props.actor ? (props.sessionLabel ?? sessionStart(props.session)) : props.name
})
const actor = computed(() => (shortId.value ? props.actor : undefined))
const live = computed(() => {
  const state = plan.value?.state ?? props.executor?.state
  return state === 'live' || state === 'headless'
})
const ownTurn = computed(() => (live.value ? reader.turn(props.session) : undefined))
const turn = computed(() => (props.activity ? ownTurn.value : undefined))
/** Whose last sign stands after the words; nobody's while the session's own turn waits. */
const signalled = computed(() => {
  if (!live.value || !reader.available(props.session, client.value)) return null
  const agent = props.activity ? undefined : (props.executor?.agent ?? undefined)
  if (props.activity ? turn.value?.state === 'waiting' : !(props.signal && agent)) return null
  return { session_id: props.session, client: client.value, agent_id: agent }
})
const explains = computed(() => props.destination && view.value.running)
const copies = computed(
  () =>
    props.destination &&
    !appCall() &&
    (view.value.place === 'custom' ||
      (plan.value?.steps.length === 1 && plan.value.steps[0]?.kind === 'copy')),
)
const caption = computed(() => {
  if (copies.value) return t('open.action.copy')
  if (explains.value) return t('open.tip.running')
  if (props.destination && view.value.where)
    return props.action
      ? `${props.action} ${view.value.where}`
      : t('open.tip.at', { where: view.value.where })
  if (props.destination && !props.action) return t('session.open')
  return actor.value ?? props.name ?? props.action
})
// The client and id have separate visible controls. Both actions name the same owner.
const ownerLabel = computed(() =>
  props.actor && shortId.value ? `${props.actor}, ${shortId.value}` : props.name,
)
const spoken = computed(() =>
  props.destination
    ? caption.value
    : openName(t, view.value, { action: props.action, name: ownerLabel.value }),
)
/** Nothing to press, so nothing to name it by: why, and who it is. */
const standing = computed(() =>
  [copies.value ? '' : view.value.hint, props.detail].filter(Boolean).join('\n'),
)
const description = computed(() => [view.value.state, standing.value].filter(Boolean).join('\n'))

/**
 * A program this computer lacks, which the surface says once: the row then says only who
 * it is, or what a press would have done, and its mark says why.
 */
const told = reportMissingPlace(() => view.value.missing)
const marked = computed(() => told && Boolean(view.value.missing))
/** What a session that opens nothing is called on its row: the holder, or the action it would be. */
const stillName = computed(
  () => actor.value ?? props.name ?? (marked.value ? props.action : undefined),
)
/** An action's words are never cut; a holder's name is, the whole of it in the button's name. */
const destinationPlace = computed(() =>
  props.destination && !explains.value && !copies.value ? placeIcon(view.value.place) : null,
)
const destinationIcon = computed(() => {
  if (explains.value) return 'info'
  return copies.value ? 'copy' : 'external-link'
})
// Only the reader offers a single icon that can stay next to a narrow header's title.
const inlineHeader = computed(() => props.destination || undefined)
const nameWhole = computed(() => props.name === undefined)
/** A bare button stands its words at its fill's inset, which words standing beside it match. */
const textInset = computed(() => props.variant === 'text')
/** A registered session gets the unknown-activity mark only while its own turn is unknown. */
const marks = computed(() =>
  openMarks(t, view.value, client.value).filter((mark) => !ownTurn.value || mark.key !== 'live'),
)
/** What a press does, and under it what the signs beside the name say, for the keyboard too. */
const tooltip = computed(() => {
  const detail = copies.value
    ? { text: t('open.action.copy'), note: '' }
    : openTip(t, view.value, {
        action: props.action,
        client: client.value,
        name: props.destination ? undefined : caption.value,
      })
  return { ...detail, words: props.destination || shortId.value ? undefined : caption.value }
})
/** Where it opens or why it does not, as the words a session that cannot be opened says. */
const markWords = computed(() => openWords(t, view.value))

// The holder this button prints, or the session as a holder of it would print.
const { busy, finished, panel, press } = useOpenPress(
  () => target.value,
  () => props.name ?? sessionName(family.value ?? plan.value?.client ?? '', props.session),
  () => emit('opened'),
)
/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => busy.value || undefined)

/**
 * A press that finds the session cannot be opened turns this button into words that
 * stand, and the button it took focus with leaves the page. Focus stays with this
 * holder: on the way to why it opens nothing now, which is what the press found out.
 */
const root = useTemplateRef<HTMLElement>('root')
watch(
  () => view.value.pressable,
  async (pressable, was) => {
    const held = root.value?.contains(document.activeElement) ?? false
    if (pressable || !was || !held) return
    await nextTick()
    moveFocus(root.value?.querySelector<HTMLElement>('.open-action-why'))
  },
)
</script>

<template>
  <span
    ref="root"
    class="open-action-root"
  >
    <TranscriptAction
      v-if="shortId"
      class="holder-read"
      :session="session"
      :client="client"
      :agent="executor?.agent"
      :label="ownerLabel"
      :short-id="name"
    >
      <span class="open-action-name one-line">{{ actor || name }}</span>
      <span
        v-if="actor"
        class="holder-id"
        >{{ shortId }}</span
      >
    </TranscriptAction>
    <VButton
      v-if="view.pressable"
      v-tooltip.detail="tooltip"
      class="open-action"
      :icon="destination"
      :data-header-inline="inlineHeader"
      :class="{ named: !shortId && !nameWhole }"
      :variant="variant"
      :size="size"
      :aria-label="spoken"
      :aria-description="description"
      :aria-busy="busyMark"
      @click="press"
    >
      <ControlIcon
        v-if="destinationPlace"
        :name="destinationPlace"
        :size="16"
      />
      <VIcon
        v-else-if="destination"
        :name="destinationIcon"
        :size="16"
      />
      <span
        v-if="!destination"
        class="open-action-words"
      >
        <VIcon
          v-if="shortId"
          class="open-action-launch"
          name="external-link"
          :size="14"
        />
        <span
          v-else
          class="open-action-name one-line"
          :class="{ whole: nameWhole }"
          >{{ caption }}</span
        >
        <span
          v-if="marks.length"
          class="open-action-marks"
        >
          <span
            v-for="mark in marks"
            :key="mark.key"
            v-tooltip.name="mark.label"
            class="open-action-mark"
            role="img"
            :aria-label="mark.label"
            :data-mark="mark.key"
          >
            <VIcon
              class="open-action-glyph"
              :name="mark.glyph"
              :size="14"
            />
          </span>
        </span>
      </span>
    </VButton>
    <!-- The words stand with no hint: the why is a control of its own beside them. -->
    <span
      v-else
      class="open-action-still"
      :class="{ 'named': !shortId && !nameWhole, 'text-inset': textInset }"
    >
      <span class="open-action-words">
        <span
          v-if="stillName && !shortId"
          v-tooltip.clipped="stillName"
          class="open-action-name one-line"
          :class="{ who: !nameWhole }"
          >{{ stillName }}</span
        >
        <!-- The why follows the last word, on its line, however the words wrap. -->
        <span
          class="open-action-place standing"
          :class="{ bare: marked }"
          ><span v-if="!marked">{{ markWords }}</span
          ><InfoTip
            class="open-action-tip"
            :label="view.hint"
          >
            {{ view.hint }}
            <template #trigger="{ toggle, popup }">
              <VButton
                class="open-action-why"
                variant="ghost"
                size="inline"
                :aria-label="view.hint"
                :aria-controls="popup.controls"
                :aria-expanded="popup.expanded"
                icon
                @click="toggle"
              >
                <VIcon
                  name="info"
                  :size="14"
                />
              </VButton>
            </template> </InfoTip
        ></span>
      </span>
    </span>
    <SessionCopy
      v-if="name && !hideCopy"
      :session="session"
    />
    <TranscriptAction
      v-if="transcript && !shortId"
      :session="session"
      :client="client"
      :agent="executor?.agent"
      :label="ownerLabel"
    />
    <SessionActivity
      v-if="turn"
      class="open-turn"
      :turn="turn"
    />
    <SessionSignal
      v-if="signalled"
      class="open-signal"
      :region="root"
      :target="signalled"
      :turn="turn"
    />
    <OpenPanel
      v-if="panel"
      :actions="panel.actions"
      :context="name ?? session"
      :notice="panel.notice"
      :offer="panel.offer"
      :opens="panel.opens"
      @close="panel = null"
      @finished="finished"
    />
  </span>
</template>

<style scoped>
.holder-id {
  color: var(--color-accent);
  font-family: var(--font-family-mono);
}

.open-action-root {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  max-width: 100%;
}

.open-turn,
.open-signal {
  padding-inline-start: var(--space-fill-inset);
}

.open-action {
  &:not(.icon-only) {
    justify-content: flex-start;
    min-width: 0;
  }

  max-width: 100%;
  text-align: start;
}

/* An action can take several lines. Its signs stay beside the first, even when the words
   alone would fit across the whole button. */
.open-action-words {
  display: flex;
  gap: 0 var(--space-2);
  align-items: baseline;
  min-width: 0;
  padding-block: var(--space-1);

  & > .open-action-launch {
    align-self: center;
  }
}

/* A host whose label stands beside the name can lift it off the button's quiet ink. */
.open-action-name {
  flex: 0 1 auto;
  color: var(--color-open-action-name, inherit);

  &.whole {
    overflow-wrap: anywhere;
    white-space: normal;
  }
}

/* Reserve room for the copy and transcript controls beside a holder. A named button
   grows only to its content. Below the space for a readable name with its signs, the
   controls can still wrap; above it only the name shortens, with the full ID on copy. */
.open-action.named,
.holder-read {
  flex: 1 1 var(--size-holder-read, 10em);
  flex-wrap: var(--holder-read-wrap, nowrap);
  row-gap: 0;
  justify-content: flex-start;
  max-width: max-content;
  font-weight: inherit;
}

:is(.open-action.named, .holder-read + .open-action) .open-action-words {
  column-gap: var(--space-1);
}

.holder-read {
  min-width: 0;
  margin-inline-start: calc(-1 * var(--space-holder-read-inset, 0px));

  /* The reason follows the name directly when the external action has no words. */
  &:has(+ .open-action-still .open-action-place.bare) {
    padding-inline-end: var(--space-1);
  }
}

/* The glyphs hold a zero-width letter for their baseline; each glyph stands its middle on
   the middle of the capitals (`--size-text-middle`), as a facet's glyph does. Centred on the name's line box, the client's
   sign stood 0.8px under the capitals of the holder's name. */
.open-action-marks {
  display: inline-block;
  flex: 0 0 auto;
  white-space: nowrap;

  &::before {
    content: '\200b' / '';
  }
}

.open-action-mark {
  display: inline;

  & + .open-action-mark {
    margin-inline-start: var(--space-1);
  }

  .holder-read + .open-action .open-action-mark + & {
    margin-inline-start: var(--space-half);
  }
}

.open-action-glyph {
  display: inline;
  vertical-align: calc(var(--size-text-middle) - 7px);
}

/* The words of a session that cannot be opened: the reason, in their own run. */
.open-action-place {
  display: inline-flex;
  flex: 0 0 auto;
  gap: var(--space-1);
  align-items: flex-start;
  max-width: 100%;
  white-space: normal;
}

/* Nothing to press, so it stands as text in the quiet ink: out of reach, and why after it.
   A holder's name keeps the ink a name has, so who it is and what keeps it shut read as two
   things rather than one run of grey. */
.open-action-still {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  color: var(--color-text-tertiary);
  font: var(--font-detail);

  .open-action-name.who {
    color: var(--color-text-muted);
  }

  /* The reason can take a line of its own. Its target is taller than a line of words. */
  .open-action-words {
    flex-wrap: wrap;
    align-items: center;
  }
}

/* The words and the why are one run of text, so the why stands after the last word wherever
   the words break, never at the far end of a line they no longer fill. */
.open-action-place.standing {
  display: block;
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* Off the last word, so the target's edge, which a forced palette draws, never touches a
   letter; its own inset makes the rest of the room before the glyph. */
.open-action-tip {
  margin-inline-start: var(--space-1);
}

/* With no words before it, the glyph follows the name closer than a second fact would;
   where the name leaves it no room, it starts the next line as a place's words do, and the
   name is not cut for it. */
.open-action-place.standing.bare {
  margin-inline-start: calc(-1 * var(--space-1));

  .open-action-tip {
    margin-inline-start: 0;
  }
}

/* A holder's words start where a pressable holder's are drawn, beside them on a card: a bare
   button's words stand at its fill's inset, so these take that inset too; a ghost or a primary
   draws its ground first, at its edge, and so these start at the edge. Taking the bare inset
   beside a ground put a session that cannot be opened 8px in from its label in Relations. */
.open-action-still.named.text-inset {
  padding-inline-start: var(--space-fill-inset);
}
</style>
