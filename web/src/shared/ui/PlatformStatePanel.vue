<script setup lang="ts" generic="T">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { statePresentation } from '@/shared/lib/uiSystem.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitOutline from '@/shared/ui/WaitOutline.vue'
import WaitStatus from '@/shared/ui/WaitStatus.vue'

const props = withDefaults(
  defineProps<{
    state: PlatformUiState<T>
    compact?: boolean
    emptyDescription?: string
    outline?: 'card' | 'diagnostics'
    /** A short, complete error can serve as the entire heading. */
    reasonAsTitle?: boolean
    retryable?: boolean
    /**
     * When the wait began (`Date.now()`), for one that began before this panel was drawn,
     * so the delay before it is shown is not counted twice.
     */
    since?: number
    /**
     * How far a long wait has got, said under its word. Given, even empty, it holds its line
     * from the wait's first moment, so its words arriving or changing move nothing; a line
     * of its own over the panel pushed the panel down and was a second sign of the wait.
     */
    waitDetail?: string
  }>(),
  {
    compact: false,
    reasonAsTitle: false,
    retryable: true,
  },
)
const emit = defineEmits<{ retry: [] }>()
const { t, te } = useI18n()

/**
 * A read that answers quickly shows nothing, and a wait once shown stays long enough to
 * be read: `loadingPresence` decides both. While the wait is not shown yet the panel
 * stands with its box and its busy mark and paints nothing, so the place it holds does
 * not collapse and grow back. Its status region (`WaitStatus`) stands, empty, for as long
 * as the panel does, whatever state it shows, and the word is written into it when the
 * wait is shown, so a screen reader hears the wait once and only when the eye sees it,
 * never for a read that answered first, and a wait that follows what was drawn is heard
 * as well as the first one. The region stands beside the panel's box, outside its busy
 * mark, so the panel has two roots and takes no class: a host places it from outside.
 * For the rest of the minimum after the wait ends, the panel goes on saying it is
 * loading in place of what it was handed. A screen that hands this panel a wait gets the delay whatever it does,
 * and the minimum as long as the panel stays; one whose own branch takes the panel away
 * keeps that branch while the rule's `held` says so; the workspace's stage keeps the
 * panel standing around its views instead.
 */
const presence = useLoadingPresence(() => props.state.status === 'loading', {
  since: () => props.since,
})
const LOADING = uiLoading<T>()
const shownState = computed<PlatformUiState<T>>(() =>
  presence.held.value && props.state.status !== 'loading' ? LOADING : props.state,
)
const pictureWaits = computed(() => shownState.value.status === 'loading' && !presence.shown.value)
const stateBox = ref<HTMLElement | null>(null)
useFocusThroughWait(
  () => stateBox.value,
  () => shownState.value.status === 'loading',
)
/** The wait is on screen, so its status region says it. */
const waitShown = computed(() => shownState.value.status === 'loading' && presence.shown.value)

const outlineMark = computed(() => (waitShown.value ? 'wait-mark' : undefined))
const reason = computed(() => ('reason' in shownState.value ? (shownState.value.reason ?? '') : ''))
const reasonText = computed(() => (te(reason.value) ? t(reason.value) : reason.value))
const useReason = computed(
  () => props.reasonAsTitle && shownState.value.status === 'error' && Boolean(reasonText.value),
)
const panelTitle = computed(() =>
  useReason.value ? reasonText.value : t(`platform.states.${shownState.value.status}`),
)
/** The wait's own line, a space while it has no words yet; none for a host that gives none. */
const waitLine = computed(() =>
  shownState.value.status === 'loading' && props.waitDetail !== undefined
    ? props.waitDetail || '\u{A0}'
    : null,
)

/**
 * `ready` and `degraded` are one branch, because they render the same payload.
 *
 * They used to be two, each with its own `<slot>`, so every background refresh
 * switched branches and Vue rebuilt the module's entire subtree instead of
 * updating it. That was measurable, not theoretical: switching to the graph
 * remounted the Vue Flow canvas — a second transformation pane, a second
 * unfitted camera — and every screen threw its content away and rebuilt it
 * while the operator was reading it.
 */
const payload = computed<T | undefined>(() =>
  'payload' in shownState.value ? shownState.value.payload : undefined,
)

/**
 * A degraded state with no reason is a refresh in flight; with a reason it is a
 * refresh that failed. Only the second is news, and only news may take a line
 * of the layout. The first used to print "Refreshing…" into the flow, so the
 * whole screen jumped 26px down and back every few seconds on a live board;
 * it is now announced to assistive technology alone, by the panel's status region.
 */
const refreshInFlight = computed(() => shownState.value.status === 'degraded' && !reason.value)

/**
 * A read that failed demands attention; every other state is a report. A wait is no
 * region of its own: its status region says it, and a second one would say it twice.
 */
const panelRole = computed(() => {
  const { status } = shownState.value
  if (status === 'error' || status === 'permission-denied') return 'alert'
  return status === 'loading' ? undefined : 'status'
})

/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => shownState.value.status === 'loading' || undefined)

/** A refusal is understood rather than broken, so it is marked with a check and not a warning. */
const panelIcon = computed(() =>
  shownState.value.status === 'permission-denied' ? 'check' : 'info',
)

/**
 * A failure is marked with a danger disc, not with the information glyph: the app
 * has no error glyph, and "i" told the reader the failure was only information.
 */
const failed = computed(
  () => shownState.value.status === 'error' || shownState.value.status === 'unavailable',
)

/** A retained sibling must wait for the same presentation as this panel's own slot. */
defineExpose({ waitHeld: presence.held })
</script>

<template>
  <template v-if="payload !== undefined">
    <aside
      v-if="shownState.status === 'degraded' && reason"
      class="platform-state-banner"
      role="status"
      :data-tone="statePresentation('platform-ui-state', shownState.status).tone"
    >
      <VIcon
        name="info"
        :size="18"
      />
      <span
        ><strong class="platform-state-banner-label">{{ t('platform.states.degraded') }}</strong
        >{{ reasonText }}</span
      >
    </aside>
    <slot :payload="payload" />
  </template>
  <!-- The empty status renders the same quiet object every ready-but-empty
       list renders, so the product has one voice for absence — and one
       message: the caller's reason when there is one, the generic line when
       there is not. This branch used to run through the band below, whose
       left-anchored icon and 68ch reason fell apart into three loose pieces
       across a wide table. -->
  <DataEmptyState
    v-else-if="shownState.status === 'empty'"
    :title="reasonText || t('platform.states.empty')"
    :description="emptyDescription"
    :compact="compact"
  >
    <template
      v-if="$slots.action"
      #action
      ><slot name="action"
    /></template>
  </DataEmptyState>
  <section
    v-else
    ref="stateBox"
    class="platform-state-panel"
    :class="{ compact, waiting: pictureWaits && !outline }"
    :data-tone="statePresentation('platform-ui-state', shownState.status).tone"
    :role="panelRole"
    :aria-busy="busyMark"
  >
    <WaitOutline
      v-if="outline && shownState.status === 'loading'"
      :layout="outline"
      :data-part="outlineMark"
    />
    <span
      v-else-if="shownState.status === 'loading'"
      class="work-dots"
      data-part="wait-mark"
      aria-hidden="true"
      :class="{ pulsing: waitShown }"
      ><i class="work-dot" /><i class="work-dot" /><i class="work-dot"
    /></span>
    <i
      v-else-if="failed"
      class="platform-state-mark"
      aria-hidden="true"
    />
    <VIcon
      v-else
      :name="panelIcon"
      :size="22"
    />
    <div
      class="platform-state-copy"
      :class="{ 'visually-hidden': outline && busyMark }"
    >
      <h2
        v-if="!pictureWaits"
        class="platform-state-title"
      >
        {{ panelTitle }}
      </h2>
      <p
        v-if="reason && !useReason"
        class="platform-state-reason"
      >
        {{ reasonText }}
      </p>
      <p
        v-else-if="waitLine !== null"
        class="platform-state-reason"
        data-part="wait-detail"
      >
        {{ waitLine }}
      </p>
    </div>
    <!-- The way out of the state belongs inside the panel that announces it.
         Three screens had a button sitting under the panel as an orphan, each
         with its own copy of the same declarations, and the panel's grid had a
         third column standing empty above it. -->
    <slot name="action">
      <VButton
        v-if="retryable && (shownState.status === 'error' || shownState.status === 'unavailable')"
        class="platform-state-retry"
        @click="emit('retry')"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </slot>
  </section>
  <WaitStatus
    :shown="waitShown"
    :refreshing="refreshInFlight"
  />
</template>

<style scoped>
/* What failed or was refused is a panel lying on the ground, a step above it. In the
   ground's own tone, which a drawer and a document stand on, it drew no box at all, and
   its status edge stood alone, bent by the corners into a bracket. A host that is not a
   ground says which step is one above it through `--color-state-panel-surface`: on the
   workspace panel the sheet stood two steps up. */
.platform-state-panel {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--space-4);
  align-content: center;
  align-items: center;
  min-height: 180px;
  padding: var(--space-6);
  color: var(--color-text);
  background: var(--color-state-panel-surface, var(--color-surface-sheet));
  border-radius: var(--radius-card);

  &.compact {
    min-height: 96px;
    padding: var(--space-4);
  }

  /* A read under way is no message to set apart: its dots stand on the ground at the
     column the content will take. As a box of the ground's tone they stood a panel's
     inset inside it, 24 px right of where everything else in the drawer starts. */
  &[aria-busy='true'] {
    padding-inline: 0;
    background: transparent;
  }

  /* A wait not long enough to be shown keeps its box and its status region, and paints
     nothing; its word arrives when it is shown. */
  &.waiting > * {
    opacity: 0;
  }
}

.platform-state-title {
  margin: 0;
  font-size: var(--font-size-section);
}

.platform-state-reason {
  max-width: 68ch;
  margin: var(--space-1) 0 0;
  color: var(--color-text-muted);
  font: var(--font-note);
}

/* A failure names itself the way the degraded banner does: a status edge on
   the panel's own ground, not a colored outline drawn around the whole box. The edge is
   a straight line, so the corners on its side are square. */
.platform-state-panel[data-tone='danger'] {
  border-inline-start: 3px solid var(--color-danger);
  border-start-start-radius: 0;
  border-end-start-radius: 0;
}

/* A read under way: three dots at a fixed size, pulsing. A squashed pulse reads as a
   rendering fault rather than as a narrower one, so they never give way. They are this
   panel's alone: a session at work is drawn by its own sign (`SessionSign`), never by dots. */
.work-dots {
  display: inline-flex;
  flex: 0 0 auto;
  gap: var(--space-1);
  align-items: center;
  height: 10px;
}

.work-dot {
  width: 5px;
  height: 5px;
  background: currentcolor;
  border-radius: 50%;
}

/* An invisible reservation has no motion and the visible phase always starts
   with the first dot. The static mark and status text are the same in either mode. */
@media (prefers-reduced-motion: no-preference) {
  .work-dots.pulsing .work-dot {
    animation: work-pulse 1.15s var(--ease-out) infinite;

    &:nth-child(2) {
      animation-delay: 0.15s;
    }

    &:nth-child(3) {
      animation-delay: 0.3s;
    }
  }
}

/* A forced palette clears every fill to its ground, and a dot is a fill, so it would
   vanish. It is painted in the palette's own text colour instead. */
@media (forced-colors: active) {
  .work-dot {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

@keyframes work-pulse {
  0%,
  70%,
  100% {
    opacity: 0.72;
    transform: translateY(0);
  }

  35% {
    opacity: 1;
    transform: translateY(-2px);
  }
}

/* A filled danger disc in the icon's 22px column, so the title keeps the place an
   icon gives it. A disc is a fill, not a drawn line, so the line budget is unchanged. */
.platform-state-mark {
  position: relative;
  display: block;
  width: 22px;
  height: 22px;
}

.platform-state-mark::before {
  content: '';
  position: absolute;
  inset: 5px;
  background: var(--color-danger);
  border-radius: 50%;
}

/* A forced palette clears every background, and the disc with it, which left the edge
   alone to say something failed. The palette has no colour for danger, so the disc takes
   its ink, as a drawn mark does elsewhere, out of the palette's reach. Written outside the
   rule above, because a nested rule names its parent through `&`, which cannot stand for
   a pseudo-element. */
@media (forced-colors: active) {
  .platform-state-mark::before {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

.platform-state-banner {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  padding: var(--space-3) var(--space-4);
  color: var(--color-text);
  font-size: var(--font-size-dense);
  background: var(--color-surface-muted);
}

.platform-state-banner-label {
  display: block;
  margin-bottom: var(--space-half);
}

.platform-state-banner[data-tone='warning'] {
  border-inline-start: 3px solid var(--color-warning);
}

/* Unnamed on purpose: this panel appears in a module, in a drawer and in a
   dialog, so it asks whichever container it happens to be standing in rather
   than naming one of them and being wrong in the other two. */
@container (width <= 560px) {
  .platform-state-panel {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .platform-state-retry {
    grid-column: 1/-1;
    width: 100%;
  }
}
</style>
