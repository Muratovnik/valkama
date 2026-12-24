<script setup lang="ts">
/**
 * The inline half of `RichText`: words, emphasis, code, links, references and the
 * pictures an item keeps (`RichImage`).
 *
 * A reference is a link only when the layers above say it resolves; otherwise
 * it is the text it was. Ids, hashes and code are set in the metadata font,
 * because they are compared character by character; a work item reference
 * stays in the reading font, as it is everywhere else in the product.
 *
 * A reference is inline, as a link in prose is, so it wraps with the words around it
 * and what is written against it stays on its last line. One that leads to a place with
 * an address of its own, a card or a document, is a link to that address; one that does
 * something else — copies, opens a file in the editor, shows a record — is a button,
 * drawn as the text it acts on (WAI-ARIA APG, button pattern: Enter and Space), an `<a>`
 * with no address and the role of a button, since a `<button>` is a box of its own. A path
 * that copies rather than opens has a dotted underline, which is what tells the two apart
 * without colour, in forced colours as well.
 *
 * A path keeps its type and width while the server decides whether it can be opened.
 * Only its underline and tooltip may change when the answer comes. A line may
 * break after each of its `/`, which a browser does not offer on its own, so a long path
 * fills the rest of its line rather than leaving it empty.
 */
import { Fragment, h } from 'vue'
import type { FunctionalComponent } from 'vue'

import { opensInPlace } from '@/shared/lib/linkPress.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { inlineWords } from '@/shared/lib/richText.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { sendToPlace } from '@/shared/lib/sentPlace.ts'
import type { TextReference } from '@/shared/lib/textReferences.ts'
import { vReferencePreview } from '@/shared/ui/referencePreviewAnchors.ts'
import RichImage from '@/shared/ui/RichImage.vue'
import { SLASH_BREAK, slashPieces } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { WHOLE_WORD } from '@/shared/ui/wholeWords.ts'

const props = defineProps<{ nodes: readonly RichInline[] }>()
defineOptions({ name: 'RichInlines' })

type ReferenceNode = Extract<RichInline, { kind: 'reference' }>

/**
 * A reference's words; a path's with a place to break after each `/` that is not text, so
 * neither its copy nor its name gains a character (`slashBreaks.ts`).
 */
const ReferenceWords: FunctionalComponent<{ path: boolean; text: string }> = ({ path, text }) => {
  const pieces = path ? slashPieces(text) : [text]
  return h(
    Fragment,
    pieces.map((piece, index) =>
      index < pieces.length - 1 ? h('span', { class: SLASH_BREAK }, piece) : piece,
    ),
  )
}

const COMMAND_FLAG = /((?<![\p{L}\p{N}_-])--\p{L}[\p{L}\p{N}_-]*)/gu
const hasCommandFlag = (text: string) => text.includes('--')
const CommandWords: FunctionalComponent<{ text: string }> = ({ text }) =>
  h(
    Fragment,
    text
      .split(COMMAND_FLAG)
      .map((part, index) => (index % 2 ? h('span', { class: WHOLE_WORD }, part) : part)),
  )

const resolve = useReferenceLinks()
/** What a reference links to here, or null where it is text. */
const linkFor = (reference: TextReference) => resolve(reference)
const titleFor = (reference: TextReference) => resolve(reference)?.title
const previewFor = (reference: TextReference) => resolve(reference)?.preview
/** Where it leads, for a link to a place; a reference that acts has none and is a button. */
const hrefOf = (reference: TextReference) => resolve(reference)?.href
/**
 * A button that is not a `<button>` says so and takes focus; a link does both by itself.
 * Both are one `<a>`, with an address or without, so that a path the server answers for
 * while it holds focus is the same element after as before, and keeps focus.
 */
const roleOf = (reference: TextReference) => (hrefOf(reference) ? undefined : 'button')
const tabStopOf = (reference: TextReference) => (hrefOf(reference) ? undefined : 0)
/** A link with a preview has that for its one hover text: its title only describes it. */
const hoverTitle = (reference: TextReference) =>
  previewFor(reference) ? undefined : titleFor(reference)
const describedAs = (reference: TextReference) =>
  previewFor(reference) ? titleFor(reference) : undefined
/** The name it is known by here; an id written as code is meant as the id. */
const knownAs = ({ code, reference }: ReferenceNode) =>
  code ? undefined : resolve(reference)?.name
/** An id shown as itself; a caption is words, whatever it stands for, and so is a name. */
const isId = (node: ReferenceNode) => !node.caption && !knownAs(node) && isIdentifier(node)
const isIdentifier = ({ code, reference }: ReferenceNode) =>
  reference.kind === 'document'
    ? code
    : reference.kind !== 'work-item' && reference.kind !== 'scoped-item'
const isPath = ({ reference }: ReferenceNode) => reference.kind === 'document'
/** What a control shows without a caption: the part of the run it covers. */
const labelOf = (node: ReferenceNode) =>
  knownAs(node) ?? resolve(node.reference)?.label ?? node.reference.value
/** What follows a control as prose; a caption stands for the whole run. */
const afterOf = ({ caption, reference }: ReferenceNode) =>
  caption ? '' : (resolve(reference)?.after ?? '')
/**
 * A path says where it leads or why it only copies. The caption is in the name
 * too, because a name that leaves out the visible words cannot be spoken to.
 */
function nameOf({ caption, reference }: ReferenceNode) {
  const named = caption ? `${inlineWords(caption)} — ${titleFor(reference)}` : titleFor(reference)
  return reference.kind === 'document' ? named : undefined
}
/**
 * Which sides of a code ground something is written against, with no space between. Its
 * inset read as a space before a comma there, so on such a side it narrows.
 */
function tight(index: number) {
  const previous = props.nodes[index - 1]
  const next = props.nodes[index + 1]
  return {
    'tight-start': previous?.kind === 'text' && /\S$/u.test(previous.text),
    'tight-end': next?.kind === 'text' && /^\S/u.test(next.text),
  }
}
/** A work item's reference written as itself, which is one word to a reader. */
const isWhole = ({ caption, code, reference }: ReferenceNode) =>
  reference.kind === 'work-item' && !caption && !code
/**
 * The face of a reference's words. As a link it is its words over the link's line, whatever it
 * names and however it was written: a path stays monospaced and drops the code's ground. A path
 * that opens nothing stands on that ground, as code does. A work item's stands whole on its line.
 */
const faceOf = (node: ReferenceNode, opens = false) => {
  if (isPath(node) && !node.caption) return opens ? 'rich-path' : ['rich-code', 'rich-path']
  if (node.code) return 'rich-path'
  return isWhole(node) ? 'rich-whole' : undefined
}
/** Absent rather than false: a control that is not waiting makes no claim about it. */
const busyOf = (reference: TextReference) => resolve(reference)?.busy || undefined

/** Opens it, leaving for the card the passage of its text the address names. */
function openLink(reference: TextReference) {
  if (reference.kind === 'work-item' && reference.written)
    sendToPlace(reference.value, reference.written)
  resolve(reference)?.open()
}

/** A link opens in place on a plain press and leaves the rest to the browser (`linkPress`). */
function press(event: MouseEvent, reference: TextReference) {
  const link = resolve(reference)
  if (!link || (link.href ? !opensInPlace(event) : event.button !== 0)) return
  event.preventDefault()
  openLink(reference)
}
/** A button acts on Enter as it goes down and on Space as it comes up; a link has its own Enter. */
function pressKey(event: KeyboardEvent, reference: TextReference) {
  if (hrefOf(reference)) return
  if (event.key === ' ') event.preventDefault()
  if (event.key !== 'Enter') return
  event.preventDefault()
  if (!event.repeat) openLink(reference)
}
function releaseKey(event: KeyboardEvent, reference: TextReference) {
  if (hrefOf(reference) || event.key !== ' ') return
  event.preventDefault()
  openLink(reference)
}
const documentTarget = (ref: TextReference) => (ref.kind === 'document' ? ref.value : undefined)
const itemReference = (ref: TextReference) => (ref.kind === 'work-item' ? ref.value : undefined)
</script>

<template>
  <template
    v-for="(node, index) in nodes"
    :key="index"
    ><template v-if="node.kind === 'text'"
      ><CommandWords
        v-if="hasCommandFlag(node.text)"
        :text="node.text"
      /><template v-else>{{ node.text }}</template></template
    ><br v-else-if="node.kind === 'break'" /><strong
      v-else-if="node.kind === 'strong'"
      class="rich-strong"
      ><RichInlines :nodes="node.children" /></strong
    ><em
      v-else-if="node.kind === 'em'"
      class="rich-em"
      ><RichInlines :nodes="node.children" /></em
    ><del
      v-else-if="node.kind === 'del'"
      class="rich-del"
      ><RichInlines :nodes="node.children" /></del
    ><!-- The link's words are its children, which this rule cannot see into. -->
    <!-- eslint-disable-next-line vuejs-accessibility/anchor-has-content -->
    <a
      v-else-if="node.kind === 'link'"
      class="rich-link text-link"
      target="_blank"
      rel="noopener noreferrer"
      :href="node.href"
      ><RichInlines :nodes="node.children" /></a
    ><RichImage
      v-else-if="node.kind === 'image'"
      :sha256="node.sha256"
      :alt="inlineWords(node.children)" /><code
      v-else-if="node.kind === 'code'"
      class="rich-code"
      :class="tight(index)"
      ><CommandWords
        v-if="hasCommandFlag(node.text)"
        :text="node.text"
      /><template v-else>{{ node.text }}</template></code
    ><template v-else-if="linkFor(node.reference)"
      ><a
        v-reference-preview="previewFor(node.reference)"
        v-tooltip.detail="hoverTitle(node.reference)"
        class="rich-reference text-link"
        :class="{ identifier: isId(node), copies: linkFor(node.reference)?.copies }"
        :href="hrefOf(node.reference)"
        :data-document-target="documentTarget(node.reference)"
        :data-open-reference="itemReference(node.reference)"
        :role="roleOf(node.reference)"
        :tabindex="tabStopOf(node.reference)"
        :aria-description="describedAs(node.reference)"
        :aria-label="nameOf(node)"
        :aria-busy="busyOf(node.reference)"
        @click="press($event, node.reference)"
        @auxclick="press($event, node.reference)"
        @keydown="pressKey($event, node.reference)"
        @keyup="releaseKey($event, node.reference)"
        ><span :class="faceOf(node, true)"
          ><RichInlines
            v-if="node.caption"
            :nodes="node.caption" /><ReferenceWords
            v-else
            :path="isPath(node)"
            :text="labelOf(node)" /></span></a
      >{{ afterOf(node) }}</template
    ><code
      v-else-if="node.code"
      class="rich-code"
      :class="[tight(index), isPath(node) && !node.caption && 'rich-path']"
      ><RichInlines
        v-if="node.caption"
        :nodes="node.caption" /><ReferenceWords
        v-else
        :path="isPath(node)"
        :text="node.reference.value" /></code
    ><RichInlines
      v-else-if="node.caption"
      :nodes="node.caption" /><span
      v-else
      :class="faceOf(node)"
      ><ReferenceWords
        :path="isPath(node)"
        :text="node.reference.value" /></span
  ></template>
</template>

<style scoped>
.rich-strong {
  font-weight: 600;
}

/* A code span wraps as words do, and each of its lines keeps the ground's inset and corners. */
.rich-code {
  --whole-word-align: baseline;

  padding: 0 var(--space-1);
  font-size: var(--font-size-interface);
  line-height: var(--line-height-line);
  overflow-wrap: var(--rich-inline-wrap, anywhere);
  white-space-collapse: preserve;
  background: var(--color-surface-recess);
  border-radius: var(--radius-status);
  box-decoration-break: clone;
}

/* A path in its own face, as large as code in the text. Its ground reaches past the letters and
   takes no room: as a link it has none, and a path that turned out to open something moved the
   words after it by the inset it lost. Nor does an inset, cloned at a line break, push the first
   directory off a line it fits. */
.rich-path {
  padding-inline: 0;
  font-family: var(--font-family-mono);
  font-size: var(--font-size-interface);
  line-height: var(--line-height-line);
}

.rich-code.rich-path {
  box-shadow:
    calc(-1 * var(--space-half)) 0 var(--color-surface-recess),
    var(--space-half) 0 var(--color-surface-recess);
}

/* A path or an identifier breaks anywhere so that it never widens the text, unless what holds
   it, a document's table, would rather widen. Words written as code inside a link are the link's
   words: its line says what they are, and the code's ground beside it said it twice. */
.rich-link,
.rich-reference {
  overflow-wrap: var(--rich-inline-wrap, anywhere);

  .rich-code {
    padding-inline: 0;
    background: none;
  }
}

/* The pointer target is the line and a little more (WCAG 2.5.8 asks 24px; a line of
   reading text is 24px): padding on an inline box widens what a pointer hits and takes no
   room in the line, so a line holding a reference stands as tall as one without. It
   reaches 2px under the words, which stay inside the line, and the rest above them, up
   to the words of the line before and no further, whatever the size: the words' own box
   is a little over 1.2em. Not below, because what a box overflows below lengthens what
   its scroller scrolls, and on a text's last line a pixel of it showed «Show all» a pixel
   short; above, nothing scrolls. Each line of a wrapped reference is drawn whole, with
   its own padding and focus ring. Focus scrolls a reference only just into view, so it keeps
   its ring's room and a hair for the scroll's whole pixel as its scroll margin, as a landing
   does (`.focus-landing`): resting on a drawer's foot, a session's name took a key's ring with
   its lower side cut. */
.rich-reference {
  padding-block: calc(1lh - 1.2em - 1px) var(--space-half);
  color: inherit;
  cursor: pointer;
  box-decoration-break: clone;
  scroll-margin: calc(var(--space-half) + var(--size-focus-ring) + var(--space-hair));

  &:focus-visible {
    outline-offset: var(--space-half);
  }

  /* The metadata font sits lower in a line of the same leading and made it a pixel taller. */
  &.identifier {
    font-family: var(--font-family-mono);
    line-height: var(--line-height-line);
  }

  &.copies {
    text-decoration-style: dotted;
  }

  /* Code is set in a one-line leading, so its reach is counted from the interface's own. */
  &.identifier,
  .rich-code &,
  &:has(> .rich-path) {
    padding-block-start: calc(var(--line-height-interface) * 1em - 1.2em);
  }

  &[aria-busy='true'] {
    cursor: progress;
  }
}

/* A work item's reference is one word: a line breaks around it, never at its hyphen, as a
   title's reference does (`WorkItemTitle`). It is no wider than a few letters, so it never
   widens its line: broken, «MAIN-» ended a question's head on a phone and «314» began the next. */
.rich-whole {
  white-space: nowrap;
}

/* A ground is inset from its words, and beside a comma or a bracket written against it
   that inset read as a space. On a side something touches, it narrows to a sliver. */
.rich-code.tight-start:not(.rich-path) {
  padding-inline-start: var(--space-half);
}

.rich-code.tight-end:not(.rich-path) {
  padding-inline-end: var(--space-half);
}
</style>
