<script setup lang="ts">
/**
 * A project's Markdown file, read in Valkama: what stands in whichever host the window has
 * room for, a pane beside what it was opened from or a drawer over it.
 *
 * Inside, a link to another Markdown file opens here and leaves the place the reader
 * was at for Back; a link to a place in this one only moves there. What a press in the
 * text says, a path copied or why not, sounds in this viewer's own status line and not
 * in the corner of the window behind it.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTitle } from '@vueuse/core'

import DocumentEditorButton from '@/widgets/document-viewer/components/DocumentEditorButton.vue'
import DocumentRemark from '@/widgets/document-viewer/components/DocumentRemark.vue'
import DocumentText from '@/widgets/document-viewer/components/DocumentText.vue'
import DocumentWindowButton from '@/widgets/document-viewer/components/DocumentWindowButton.vue'
import type {
  DocumentFailure,
  DocumentView,
} from '@/widgets/document-viewer/composables/useDocumentView.ts'
import { useFocusKeeper } from '@/widgets/document-viewer/composables/useFocusKeeper.ts'
import { useReaderPlace } from '@/widgets/document-viewer/composables/useReaderPlace.ts'
import { useViewerStatus } from '@/widgets/document-viewer/composables/useViewerStatus.ts'

import {
  provideDocumentOpener,
  useDocumentOpener,
} from '@/entities/project-document/documentLinks.ts'
import { matchAnchor } from '@/entities/project-document/planSection.ts'

import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { toClipboard } from '@/shared/lib/copyNote.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { blockAtLine } from '@/shared/lib/richText.ts'
import { findPlace, splitPlace } from '@/shared/lib/textPlace.ts'
import { suffixTarget } from '@/shared/lib/textReferences.ts'
import OverlayHeader from '@/shared/ui/OverlayHeader.vue'
import { pageWasTouched } from '@/shared/ui/overlayStack.ts'
import { markPlace, showPlace, unmarkPlace } from '@/shared/ui/placeMark.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  view: DocumentView
  /** It stands in a pane, beside what a link here may open, and not over it. */
  beside?: boolean
  /** A tab provides the way out. */
  embedded?: boolean
  /** The document is the whole window, at an address of its own, with nothing to close. */
  page?: boolean
}>()

const { t } = useI18n()
// One view for the window's life, so its parts can stand here unwrapped for the template.
const {
  back,
  canGoBack,
  close,
  document: shownFile,
  failure,
  focusRight,
  go,
  loading,
  parsed,
  place,
  placement,
  previous,
  refresh,
  staleness,
  title,
} = props.view

const { isQuiet, said, say, status, warns } = useViewerStatus(
  props.view,
  () => destination.value.problem,
)
const outer = useDocumentOpener()
provideDocumentOpener({
  // Read through, not copied: the editor's name follows the setting and the language.
  get editor() {
    return outer.editor
  },
  openFile: outer.openFile,
  openFolder: outer.openFolder,
  openDocument: ({ path, project, suffix }) => {
    go({ path, project, suffix })
    return true
  },
  say: (message, kind) => void say(message, kind),
})

// A page is the window, whose tab takes the document's title.
if (props.page) useTitle(title)
const path = computed(() => place.value?.path ?? '')
const project = computed(() => place.value?.project ?? '')
const closeLabel = computed(() =>
  props.page || props.embedded ? '' : t('documentLinks.viewer.close'),
)
const headingLevel = computed(() => (props.page ? 'h1' : 'h2'))
const refreshLabel = computed(() => t('documentLinks.viewer.refresh'))
const refreshTitle = computed(() => t('documentLinks.viewer.refreshTitle'))
const copyTitle = computed(() => t('documentLinks.viewer.copyPath', { path: path.value }))
/** What a press does: the path is on the line, and said whole over it while it is cut. */
const copyHint = computed(() => t('documentLinks.viewer.copyPathHint'))
const backTitle = computed(() =>
  t('documentLinks.viewer.backTo', { path: previous.value?.path ?? '' }),
)

function failureWords(reason: DocumentFailure): string {
  if (reason.kind === 'tooLarge') {
    const size = t('documentLinks.viewer.sizeKib', { size: Math.ceil(reason.size / 1024) })
    return t('documentLinks.viewer.failure.tooLarge', { size })
  }
  return t(`documentLinks.viewer.failure.${reason.kind}`, {
    path: path.value,
    project: project.value,
  })
}

const panel = computed<PlatformUiState | null>(() => {
  const reason = failure.value
  if (reason)
    return {
      interface_version: 'valkama-ui-state',
      status: reason.kind === 'unreachable' ? 'error' : 'unavailable',
      reason: failureWords(reason),
    }
  return loading.value ? { interface_version: 'valkama-ui-state', status: 'loading' } : null
})

/** Refreshing has a point where there is a text to renew or a read worth trying again. */
const canRefresh = computed(() =>
  shownFile.value ? staleness.value?.kind !== 'deleted' : failure.value?.kind === 'unreachable',
)

/** Another window has a point only while there is a text here it would show as well. */
const canOpenWindow = computed(
  () =>
    !props.page && shownFile.value !== null && (staleness.value?.kind ?? 'changed') === 'changed',
)

const root = ref<HTMLElement | null>(null)
const header = ref<InstanceType<typeof OverlayHeader> | null>(null)
const scroller = ref<HTMLElement | null>(null)
const text = ref<InstanceType<typeof DocumentText> | null>(null)
const refusal = ref<HTMLElement | null>(null)
function anchorProblem(repeated: boolean, suffix: string) {
  if (repeated) return t('documentLinks.viewer.anchorRepeated', { anchor: suffix })
  if (staleness.value || placement.value.kind === 'scroll')
    return t('documentLinks.viewer.anchorGone', { anchor: suffix })
  return t('documentLinks.viewer.anchorMissing', { anchor: suffix })
}

/** The passage a link names, as the text drawn holds it: its block, and whether it is the same. */
const passage = ref<{ block: number; status: 'changed' | 'found' | 'missing' | null }>({
  block: -1,
  status: null,
})
let passageRange: Range | null = null
const passageWords = computed(() => {
  const { status } = passage.value
  return status === 'changed' || status === 'missing' ? t(`textPlace.${status}`) : ''
})
/** Looked for each time a text is drawn, since what it says may be another now. */
function seekPassage() {
  const named = splitPlace(place.value?.suffix ?? '').place
  const drawn = text.value?.root
  unmarkPlace(passageRange)
  const found = named && drawn ? findPlace(drawn, named) : null
  passageRange = found?.range ?? null
  const element = passageRange?.startContainer.parentElement
  passage.value = {
    block: element ? (text.value?.indexOf(element) ?? -1) : -1,
    status: found?.status ?? null,
  }
  if (passageRange) markPlace(passageRange)
}
onBeforeUnmount(() => unmarkPlace(passageRange))

const destination = computed(() => {
  const shown = parsed.value
  const suffix = splitPlace(place.value?.suffix ?? '').anchor
  const target = suffixTarget(suffix)
  const marks = new Set<number>()
  // A passage found is where the reader was sent, whatever became of the anchor over it.
  if (passage.value.block !== -1)
    return { marks: marks.add(passage.value.block), problem: passageWords.value }
  let problem = ''
  if (shown && target?.kind === 'anchor') {
    const match = matchAnchor(shown, target.id)
    if (match.status === 'found') marks.add(match.first)
    else problem = anchorProblem(match.status === 'repeated', suffix)
  } else if (shown && target?.kind === 'lines') {
    const first = blockAtLine(shown, target.first)
    const last = blockAtLine(shown, target.last)
    if (first && last) {
      const end = shown.blocks.indexOf(last)
      for (let at = shown.blocks.indexOf(first); at <= end; at++) marks.add(at)
    } else problem = t('documentLinks.viewer.lineMissing', { anchor: suffix })
  }
  return { marks, problem: [problem, passageWords.value].filter(Boolean).join(' · ') }
})
const marked = computed(() => destination.value.marks)

/**
 * Focus follows the reader, while `focusRight` says it may. A block a link sent them to is an
 * answer to the press, ringed when a key made it (`moveFocus`); the head of a document just
 * opened is only where reading starts, and the input that opened it decides. A page opened by
 * an address or a reload answers nothing: focus waits on what it is read with, unringed, where
 * the keys that scroll work.
 */
function land(box: HTMLElement | null) {
  if (props.page && !pageWasTouched()) scroller.value?.focus({ preventScroll: true })
  else if (box) moveFocus(box, { preventScroll: true })
  else header.value?.focusTitle()
}

watch(placement, async (aim) => {
  said.value = ''
  await nextTick()
  if (placement.value !== aim) return
  seekPassage()
  const first = marked.value.values().next().value ?? -1
  await nextTick()
  if (placement.value !== aim) return
  if (aim.kind === 'suffix') {
    const body = scroller.value
    const box = first === -1 || !body ? null : (text.value?.bring(first, body) ?? null)
    if (!box) body?.scrollTo({ top: 0 })
    else if (passageRange) showPlace(passageRange, body)
    focusRight.take(() => land(box))
  } else {
    scroller.value?.scrollTo({ top: aim.top })
    focusRight.take(() => {
      if (!aim.link) land(null)
      else if (!focusLink(aim.link)) {
        land(null)
        void say(t('documentLinks.viewer.linkGone'), 'refused')
      }
    })
  }
  focusRight.spend()
})

const { focusLink, lineAt, windowSuffix } = useReaderPlace({
  focusHead: () => header.value?.focusTitle(),
  marked,
  parsed,
  root,
  scroller,
  text,
  view: props.view,
})

/**
 * Beside what it was opened from nothing else takes focus as it opens, so it comes in here as
 * a read starts, before anything is known of what it comes to: from then on Escape closes
 * this and not the card, for a text and a refusal alike. A drawer has its own first control
 * to go to.
 */
function comeIn() {
  if (props.beside && loading.value) focusRight.take(() => header.value?.focusTitle())
}
onMounted(comeIn)
watch(place, comeIn, { flush: 'post' })

/** What held focus went with the state: a refusal is what to read now, else the title. */
useFocusKeeper(root, () => {
  if (failure.value && refusal.value) refusal.value.focus({ preventScroll: true })
  else header.value?.focusTitle()
})

/** The block an element stands in, or with none the one a link sent the reader to or being read. */
function blockAt(element: Element | null) {
  if (element) return text.value?.indexOf(element) ?? -1
  const sent = marked.value.values().next().value
  if (sent !== undefined) return sent
  return scroller.value && text.value ? text.value.topIndex(scroller.value) : -1
}

/** A link leaves a document over the card for what it opens; beside, both stand. */
function leaveForLink() {
  if (!props.beside) close()
}

async function copyPath() {
  if (await toClipboard(path.value)) await say(t('documentLinks.copied'), 'done')
  else await say(t('documentLinks.copyFailed'), 'refused')
}
</script>

<template>
  <article
    ref="root"
    class="document-viewer"
  >
    <OverlayHeader
      ref="header"
      class="document-head"
      :class="{ 'in-tab': embedded }"
      :title="title"
      :close-label="closeLabel"
      :heading="headingLevel"
      focusable-title
      single-line
      @close="close"
    >
      <template
        v-if="canGoBack"
        #start
      >
        <VButton
          v-tooltip.name="backTitle"
          variant="ghost"
          :aria-label="backTitle"
          icon
          @click="back"
        >
          <VIcon name="chevron-left" />
        </VButton>
      </template>
      <template #meta>
        <p class="document-where">
          <span
            v-tooltip.clipped="project"
            class="document-project one-line"
            >{{ project }}</span
          >
          <span aria-hidden="true"> · </span>
          <button
            v-tooltip.detail="{ text: copyHint, words: path }"
            class="document-path one-line"
            type="button"
            :aria-label="copyTitle"
            @click="copyPath"
          >
            <bdi>{{ path }}</bdi>
          </button>
        </p>
      </template>
      <template #actions>
        <VButton
          v-if="canRefresh"
          v-tooltip.name="refreshTitle"
          variant="ghost"
          :aria-label="refreshLabel"
          icon
          @click="refresh"
        >
          <VIcon name="refresh" />
        </VButton>
        <DocumentRemark
          v-if="shownFile"
          :block-at="blockAt"
          :body="scroller"
          :view="view"
          @sent="(message) => say(message, 'done')"
        />
        <DocumentEditorButton
          :view="view"
          :line="lineAt"
        />
        <DocumentWindowButton
          v-if="canOpenWindow && place && shownFile"
          :place="place"
          :revision="shownFile.revision"
          :suffix="windowSuffix"
          @opened="close"
          @unconfirmed="say(t('documentLinks.viewer.unconfirmed'), 'refused')"
        />
      </template>
    </OverlayHeader>
    <!-- Always there, so that what it comes to say is heard. -->
    <p
      class="document-status"
      role="status"
      :class="{ 'is-quiet': isQuiet }"
    >
      <VIcon
        v-if="warns"
        class="document-status-mark"
        name="alert"
        :size="14"
      />
      {{ status }}
    </p>
    <div
      ref="scroller"
      class="document-body"
      tabindex="-1"
      data-overlay-scroller
    >
      <div
        v-if="panel"
        ref="refusal"
        class="document-refusal"
        tabindex="-1"
      >
        <PlatformStatePanel
          outline="text"
          :state="panel"
          :retryable="false"
          compact
        />
      </div>
      <DocumentText
        v-else-if="parsed"
        ref="text"
        :centred="page"
        :document="parsed"
        :marked="marked"
        :path="path"
        :project="project"
        @leave="leaveForLink"
      />
    </div>
  </article>
</template>

<style scoped>
.document-viewer {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.document-head {
  flex: 0 0 auto;
  padding: var(--space-4) max(var(--space-5), var(--document-inset, 0px));

  &.in-tab {
    padding-block: var(--space-3);
    border: 0;
  }
}

/* The path's end tells two files apart, so a long one gives up its start, and the whole
   of it stands in the tooltip. */
.document-where {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.document-project {
  flex: 0 1 auto;
  max-width: 40%;
}

.document-path {
  min-height: 24px;
  padding: 0;
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  direction: rtl;
  background: transparent;
  cursor: copy;

  &:hover {
    color: var(--color-text);
  }
}

/* A band of its own tone, under the head's rule, that takes no room with nothing to say.
   It is still there then, because a status region has to exist before what it announces. */
.document-status {
  display: flex;
  flex: 0 0 auto;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) max(var(--space-5), var(--document-inset, 0px));
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  background: var(--color-surface-muted);

  &.is-quiet {
    padding-block: 0;
    background: transparent;
  }
}

.document-status-mark {
  color: var(--color-warning);
}

/* On a page of its own the body spans the column a table or code may take, which is wider
   than the head's, and its gutter is kept on both sides so that the text centred in it
   stands under the head whether or not the text scrolls. */
.document-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  padding: var(--space-5) max(var(--space-6), var(--document-column-inset, 0px)) var(--space-8);
  overflow-y: auto;
  overscroll-behavior: contain;
  outline: none;
  scrollbar-gutter: var(--document-scrollbar-gutter, auto);
}

/* A refusal stands where the text would, as wide as its line. */
.document-refusal {
  max-width: var(--document-refusal-width, none);
  margin-inline: auto;
}

/* A narrow host gives the text more of its width. The text keeps a step more than the head,
   as on a wide one, and the mark a target gets reaches less far into that gutter: with the
   wide reach its ring stood on the pane's edge, and now it has the room it has above.
   Nothing is centred there, so a gutter kept on the start side would only take width. */
@container overlay (width <= 560px) {
  .document-head,
  .document-status {
    padding-inline: var(--space-4);
  }

  .document-body {
    --document-mark-reach: var(--space-2);

    padding-inline: var(--space-5);
    scrollbar-gutter: auto;
  }
}
</style>
