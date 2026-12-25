<script setup lang="ts">
/**
 * The frame of every command dialog: its head, a body that scrolls what it holds, and a foot of
 * buttons. What the form says of a change (`note`) and why a submit was refused (`error`) stand
 * at the end of the body, and while the form is longer than the dialog at its lower edge over
 * what scrolls under it; a control focused from the keyboard is kept clear of those words, and
 * its ring whole inside the body, as the focus comes to it and while it stays there as the words
 * come, change or grow and as the body gets shorter, so no focus stands under them. A text area
 * taller than the room the words leave keeps the line its caret is on in sight.
 *
 * While it is `busy`, what the form waits for may disable the control that had focus, and the
 * browser then drops focus to the page; once it is done, that control takes focus back, unless
 * the reader has put it somewhere since. Saved from the keyboard, a refused save left the focus
 * on the page, and the next Tab went to Cancel.
 *
 * What is typed in a dialog is not dropped by leaving it. While the host says something would go
 * (`unsaved`), every way out, Escape, the cross, a press beside it and the foot's own (`leave` of
 * the `footer` slot), asks first, in the foot's place. A dialog whose draft stays for the next
 * opening (`keeps`) closes at the first three and asks at the foot's, which is how it is thrown
 * away (`drop`).
 *
 * Its parts are `data-part` `dialog-body`, `said`, the box of those words, and `leaving`.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import { caretLine } from '@/shared/lib/caretLine.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import DialogWriteNotice from '@/shared/ui/DialogWriteNotice.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import OverlayHeader from '@/shared/ui/OverlayHeader.vue'
import OverlayHost from '@/shared/ui/OverlayHost.vue'
import type { OverlayPaneNames, OverlayPlacement, PaneFit } from '@/shared/ui/overlayPanes.ts'
import type { TextRun } from '@/shared/ui/textRuns.ts'

const props = withDefaults(
  defineProps<{
    closeLabel: string
    open: boolean
    title: string
    /** A reading dialog can hold forms of its own, so the frame becomes a plain container. */
    asForm?: boolean
    busy?: boolean
    /** Which record this dialog is about: a card number and its title, as `OverlayHeader` takes it. */
    context?: string | readonly TextRun[]
    /** Why the last submit did not go through. */
    error?: FailureWords
    /** The dialog is as wide as what it holds, such as a picture, where the window has the room. */
    fitted?: boolean
    /** Closed but by the foot, it keeps what is typed for its next opening. */
    keeps?: boolean
    /**
     * What the form says over the foot while it stands, such as what a change will mean when it
     * is saved; `noteId` is its id, for the field it describes.
     */
    note?: string
    noteId?: string
    pane?: OverlayPaneNames | null
    paneRoom?: number
    placement?: OverlayPlacement
    /** The conversation or patch owns its scroller inside the taller dialog. */
    reader?: boolean
    /** A long subject stays on one line, with its full text in the header's hint. */
    singleLineTitle?: boolean
    /** What it holds grows as it is read, so the scrollbar's room is kept from the start. */
    steadyScroll?: boolean
    subtitle?: string
    surfaceClass?: string
    /** Something typed would be lost with the dialog. */
    unsaved?: boolean
    variant?: 'drawer' | 'dialog'
    writeAction?: string
    /** No confirmation came back. A retry requires the user to check the outcome. */
    writeUnconfirmed?: boolean
    writeWarning?: string
    /** A write is on its way. Dismissal and submission wait for its outcome. */
    writing?: boolean
  }>(),
  {
    subtitle: '',
    asForm: true,
    surfaceClass: '',
    busy: false,
    context: '',
    error: '',
    note: '',
    noteId: undefined,
    placement: 'center',
  },
)

const emit = defineEmits<{
  'acknowledge-write': []
  'close': []
  /** What was typed is given up; `close` follows. */
  'drop': []
  'pane-close': []
  'pane-fit': [fit: PaneFit | null]
  'submit': []
}>()

/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => props.busy || props.writing || undefined)
const frameTag = computed(() => (props.asForm ? 'form' : 'div'))
const drawer = computed(() => props.variant === 'drawer')
const frame = ref<HTMLElement | null>(null)

const { t } = useI18n()
const leaving = ref(false)
watch([() => props.open, () => props.unsaved], () => {
  leaving.value = false
})

function requestClose() {
  if (props.writing) return
  // The same way out, taken while the question stands, answers it as the strip's own Escape does.
  if (leaving.value) leaving.value = false
  else if (props.unsaved && !props.keeps) leaving.value = true
  else emit('close')
}

function drop() {
  leaving.value = false
  emit('drop')
  emit('close')
}

function leave() {
  if (props.writing) return
  if (props.unsaved) leaving.value = true
  else drop()
}

function requestSubmit() {
  if (!props.writing && !props.writeUnconfirmed && !leaving.value) emit('submit')
}

/**
 * The control in the form that had focus as the dialog began to wait takes it back once the
 * wait is over, if it fell to the page (`useFocusThroughWait`), as a key or a press put it
 * (`moveFocus`); the body's own rule then shows it (`keepClear`). A control the wait took away
 * or left disabled takes nothing, and neither does a dialog that closed.
 */
useFocusThroughWait(
  () => frame.value,
  () => Boolean(busyMark.value),
  (held) => {
    if (props.open && held.isConnected) moveFocus(held, { preventScroll: true })
  },
)
/**
 * The box that scrolls what the dialog holds, handed to what stands among the head's `actions`,
 * still while it scrolls, for a way through what it holds.
 */
const body = ref<HTMLElement | null>(null)

/**
 * How tall the words over the foot stand while they say something, to the next whole pixel,
 * which the body keeps clear at its lower edge for what the keyboard reaches (`scroll-padding`),
 * so a focused control scrolls out from under them. Without it a Tab stopped on a control wholly
 * under the words, as the browser saw it inside the body.
 */
const said = ref<HTMLElement | null>(null)
const saidHeight = ref(0)
useResizeObserver(said, ([entry]) => {
  saidHeight.value = Math.ceil(entry?.borderBoxSize[0]?.blockSize ?? 0)
  keepClear()
})
useResizeObserver(body, () => {
  keepClear()
})
const saying = computed(() => Boolean(props.error || props.note || props.writeUnconfirmed))
const saidRoom = computed(() => (saying.value ? saidHeight.value : 0))
const bodyRoom = computed(() =>
  saidRoom.value ? { '--size-said-room': `${String(saidRoom.value)}px` } : undefined,
)
/** A pixel past the ring: a scroll stops at a whole pixel, and left a fraction under an edge. */
const HAIR = 1

/**
 * How far the focus ring reaches out of `control` (`base.css`): none where the control shows
 * focus its own way.
 */
function ringOf(control: HTMLElement) {
  const style = getComputedStyle(control)
  return style.outlineStyle === 'none'
    ? 0
    : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset)
}

/**
 * Where a text field ends with what it says of itself under it: its hint belongs to it, so the
 * field scrolls until both are in sight wherever they fit together, and again as typing makes it
 * taller. Conditions counted what they make behind the words over the foot, where nobody saw it.
 */
function lowerEnd(control: HTMLElement, box: DOMRect) {
  if (!control.matches('input, textarea')) return box.bottom
  const told = (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => id && body.value?.querySelector(`#${CSS.escape(id)}`))
    .filter((words): words is Element => words instanceof Element && !said.value?.contains(words))
    .map((words) => words.getBoundingClientRect())
    .filter((words) => words.height > 1 && words.top >= box.bottom)
  return Math.max(box.bottom, ...told.map(({ bottom }) => bottom))
}

/**
 * The control focused from the keyboard in the body is scrolled until it stands whole with its
 * ring in what the body shows: under the body's top edge, and over the words while they stand at
 * its lower edge, else over that edge itself. A text area too tall for that keeps the line its
 * caret is on in sight, and any other control its lower end; the body itself, which the browser
 * focuses while nothing in it can take focus, is not scrolled. It runs on every change of where
 * those edges stand against that control: as the focus comes to it, and while the focus stays,
 * as the words come, change or grow (their observer) and as the body gets shorter (its own).
 * The browser's own scroll to a text field shows only its caret, and left the rest of a
 * description's box under a refusal; it brought a control flush with an edge, and cut off the
 * side of the ring there; the room the body keeps is measured a frame late; and, answered as the
 * focus came alone, a refusal that arrived after a Shift+Tab back into the form stood over all
 * of the focused tab. Kept by its lower end, a tall description took the line its caret was on
 * over the body's top edge as a refusal came; and the body, focused, was taken for a control in
 * it and scrolled toward its end at every change.
 */
function keepClear() {
  const scroller = body.value
  const words = said.value
  const focused = document.activeElement
  if (!scroller || !(focused instanceof HTMLElement) || focused === scroller) return
  if (!scroller.contains(focused) || words?.contains(focused)) return
  if (!focused.matches(':focus-visible')) return
  const top = scroller.getBoundingClientRect().top + scroller.clientTop
  const edge = top + scroller.clientHeight
  const lower = words ? Math.min(edge, words.getBoundingClientRect().top) : edge
  const ring = ringOf(focused) + HAIR
  const whole = focused.getBoundingClientRect()
  const box =
    focused instanceof HTMLTextAreaElement && whole.height + 2 * ring > lower - top
      ? caretLine(focused)
      : whole
  const low = box === whole ? lowerEnd(focused, whole) : box.bottom
  const end = low - whole.top + 2 * ring > lower - top ? box.bottom : low
  const under = end + ring - lower
  const over = top - (box.top - ring)
  if (under > 0) scroller.scrollBy({ top: Math.ceil(under) })
  else if (over > 0) scroller.scrollBy({ top: -Math.min(Math.ceil(over), Math.floor(-under)) })
}
</script>

<template>
  <OverlayHost
    layer="command"
    :variant="variant"
    :open="open"
    :title="title"
    :aria-label="title"
    :surface-class="surfaceClass"
    :fitted="fitted"
    :reader="reader"
    :placement="placement"
    :pane="pane"
    :pane-room="paneRoom"
    @close="requestClose"
    @pane-close="emit('pane-close')"
    @pane-fit="(fit) => emit('pane-fit', fit)"
  >
    <component
      :is="frameTag"
      ref="frame"
      class="dialog-frame"
      :class="{ 'is-paired': pane, 'is-reader': reader, 'is-drawer': drawer }"
      :aria-busy="busyMark"
      @submit.self.prevent="requestSubmit"
    >
      <OverlayHeader
        class="dialog-frame-head"
        :title="title"
        :single-line="singleLineTitle"
        :subtitle="subtitle"
        :context="context"
        :close-label="closeLabel"
        :close-disabled="writing"
        :focusable-title="Boolean(pane)"
        @close="requestClose"
      >
        <template
          v-if="$slots.tools"
          #tools
        >
          <slot name="tools" />
        </template>
        <template
          v-if="$slots.actions"
          #actions
        >
          <slot
            name="actions"
            :scroller="body"
          />
        </template>
      </OverlayHeader>
      <div
        ref="body"
        class="dialog-frame-body"
        data-part="dialog-body"
        :class="{ 'is-steady': steadyScroll, 'reader-body': reader }"
        :style="bodyRoom"
        @focusin="keepClear"
        @input="keepClear"
      >
        <slot />
        <!-- A refused submit is announced where the operator is looking: at the
             end of the form they just tried to send, not in a corner banner, and
             above the foot's buttons while the form is longer than the dialog. What
             the form says of a change stands there too, over the refusal. -->
        <div
          v-if="saying"
          ref="said"
          class="dialog-frame-said"
          data-part="said"
        >
          <small
            v-if="note"
            :id="noteId"
            class="dialog-frame-note"
            >{{ note }}</small
          >
          <DialogWriteNotice
            v-if="writeUnconfirmed"
            part="warning"
            :warning="writeWarning"
          />
          <p
            v-else-if="error"
            class="dialog-frame-error"
            role="alert"
          >
            {{ failureSentence(error) }}
          </p>
          <FailureAnswer
            v-if="error"
            :failure="error"
          />
        </div>
      </div>
      <div
        v-if="leaving"
        class="dialog-frame-leaving"
        data-part="leaving"
      >
        <ConfirmStrip
          tone="danger"
          :message="t('unsaved.question')"
          :confirm-label="t('unsaved.drop')"
          :cancel-label="t('unsaved.keep')"
          @confirm="drop"
          @cancel="leaving = false"
        />
      </div>
      <!-- Hidden, not gone: the press that asked takes focus back once the question is answered. -->
      <footer
        v-if="$slots.footer"
        v-show="!leaving"
        class="dialog-frame-footer"
      >
        <DialogWriteNotice
          v-if="writing"
          class="dialog-frame-writing"
          part="status"
        />
        <!-- An action in the sticky warning took the room the focused field needed on shorter windows. -->
        <DialogWriteNotice
          v-else-if="writeUnconfirmed"
          part="retry"
          :action="writeAction"
          @acknowledge="emit('acknowledge-write')"
        />
        <slot
          name="footer"
          :leave="leave"
        />
      </footer>
    </component>
    <!-- Outside the form: a button in a form sends it unless told otherwise, and what is
         read beside a dialog must not answer for it. -->
    <template #pane>
      <slot name="pane" />
    </template>
  </OverlayHost>
</template>

<style scoped>
/* A dialog floats inset from the window, or on a narrow one stands across all of it, and its
   host, which this always is in, says which (`OverlayHost`): across the window it keeps no
   corners and a smaller inset, the same for its head, its body and its foot, so that their
   edges stay in one line. */
.dialog-frame {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr);
  max-height: calc(100dvh - 2 * var(--space-dialog-gutter));
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  background: var(--color-surface);
  overflow: hidden;
  border-radius: var(--radius-dialog);
  box-shadow: var(--shadow-overlay);

  &.is-paired,
  &.is-reader {
    flex: 1 1 auto;
  }

  &.is-drawer {
    flex: 1 1 auto;
    max-height: 100%;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
}

/* Its rows stand at the top: beside a pane the frame is as tall as the window, and rows
   stretched to fill it opened a hole between the head and the first of them.
   What it holds that sticks to its top or bottom edge sticks inside its inset, as the browser
   keeps a stuck box clear of the scroller's padding, so the inset passes over the top of it
   with what scrolls showing through: it is told to stand that much further out
   (`--size-stuck-top`, `--size-stuck-bottom`), at the very edge.
   What the keyboard reaches scrolls in whole with its focus ring (WCAG 2.4.11, Focus Not
   Obscured): the body keeps free at its top and lower edges the ring's offset and width
   (`base.css`) and a hair, since the scroll stops at a whole pixel and left a fraction of a pixel
   cut (`--size-ring-room`); flush with an edge, the edge cut off that side of the ring. While
   words are stuck over the foot, the lower edge keeps as much more as they stand tall
   (`--size-said-room`, measured). */
.dialog-frame-body {
  --size-stuck-top: calc(-1 * var(--space-dialog-inset));
  --size-stuck-bottom: calc(-1 * var(--space-dialog-inset));
  --size-said-room: 0px;
  --space-body-end: var(--space-dialog-inset);

  position: relative;
  display: grid;
  gap: var(--space-6);
  align-content: start;
  min-height: 0;
  padding: var(--space-dialog-inset) var(--space-body-end) var(--space-dialog-inset)
    var(--space-dialog-inset);
  overflow-y: auto;
  scroll-padding-block: var(--size-ring-room) calc(var(--size-said-room) + var(--size-ring-room));

  &.reader-body {
    grid-template-rows: minmax(0, 1fr);
    align-content: stretch;
    overflow: hidden;
  }
}

/* Paid for out of the end inset, so the words end where they would with no scrollbar. One that
   arrived later narrowed all of it by its width, and every line broke somewhere else. */
.dialog-frame-body.is-steady {
  --space-body-end: calc(var(--space-dialog-inset) - var(--size-scrollbar));

  scrollbar-gutter: stable;
}

/* The head draws its own inset, the floating one; across the window it takes the body's. */
.dialog-frame > .dialog-frame-head {
  padding: var(--space-dialog-inset);
}

/* What the form says of a change and why a submit was refused, the refusal under it, nearer
   the buttons: at the end of the form, and while the form is longer than the dialog, at the
   body's lower edge over what scrolls under it, right above the foot's buttons. At the end of a
   long form alone a refusal stood out of sight under the fold, and a press on Save seemed to do
   nothing. It sticks at the very edge (`--size-stuck-bottom`) on the dialog's own ground, which
   reaches that edge and a step above its words, given back by its margins so that a form that
   fits lays it where it always stood. No room is held for it: it comes with its words and goes
   with them, and the foot moves by its height, rather than stand as a blank over the buttons
   while nothing is said. */
.dialog-frame-said {
  position: sticky;
  inset-block-end: var(--size-stuck-bottom);
  z-index: 1;
  display: grid;
  gap: var(--space-3);
  padding-block: var(--space-3) var(--space-dialog-inset);
  margin: calc(-1 * var(--space-3)) 0 calc(-1 * var(--space-dialog-inset));
  background: var(--color-surface);
  container-type: scroll-state;

  /* While it stands over what scrolls, a hairline says so: under a field's label with its field
     out of sight, «enter a title» read as that field's own words. */
  &::before {
    content: '';
    position: absolute;
    inset: 0 calc(-1 * var(--space-body-end)) auto calc(-1 * var(--space-dialog-inset));
    border-block-start: 1px solid transparent;
  }
}

@container scroll-state(stuck: block-end) {
  .dialog-frame-said::before {
    border-color: var(--color-rule);
  }
}

.dialog-frame-note {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.dialog-frame-error {
  margin: 0;
  color: var(--color-danger);
  font-size: var(--font-size-interface);
}

.dialog-frame-writing {
  margin-inline-end: auto;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.dialog-frame-footer,
.dialog-frame-leaving {
  padding: var(--space-4) var(--space-dialog-inset);
  border-top: 1px solid var(--color-rule);

  /* Keep a whole field and its ring above the warning when the actions wrap. */
  @media (height <= 480px) {
    padding-block: var(--space-3);
  }
}

.dialog-frame-footer {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  justify-content: flex-end;
  align-items: center;
}
</style>
