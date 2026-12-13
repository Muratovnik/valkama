<script setup lang="ts">
/**
 * A name of two parts on one line, such as a pair of a chart split by a second dimension,
 * «claude-opus-5-5 · high»: short of room the first part gives way, cut with an ellipsis, and
 * the end that tells the pairs apart (`end`, the separator and the second part) stays whole.
 * Cut from its end as any one-line name is, «claude-opus-5-5 · …» stood twice in one chart, and
 * the reader could not tell the two rows apart.
 *
 * The end gives way only when even it is wider than the line, and then from its own end, after
 * the first part has kept room for its ellipsis alone, so the line still shows that something
 * stands before it. A name with no end, or one `end` does not close, is plain text, cut by the
 * host's own rule.
 *
 * Stacked (`stacked`), as a list of names of free text asks, a part takes a line of its own, the
 * end under the start, and each is cut at its own end: a task's title is on either side of a pair
 * there, and each part's start, a task's reference, stays whole on its line.
 *
 * When identifiers differ at their ends (`keepEnds`), each stacked line keeps its last word or
 * revision beside the ellipsis. The full label remains the control's text and its hint.
 *
 * Whole (`whole`), as a model's id asks, the start is never cut, and the end beside it takes
 * what the line leaves, cut at its own end: the host keeps the line as wide as the start.
 *
 * The words are the name's whole text, in order, as the element around it reads them: a host
 * that names a control by its content, or reads it into a hint while it is cut, gets the whole
 * pair. `innerText` alone breaks a line between the two parts, which are boxes of their own. The
 * host keeps the line itself: its box, its ink and the hint that says the name whole.
 *
 * A name that holds a work item's title comes with its runs (`runs`, `titleRuns`), and is drawn in
 * them (`textRuns.ts`): the title's code as code, without its backticks, its reference whole. Each
 * part is drawn in its own share of the runs, cut where the end starts (`cutRuns`). A name with no
 * runs is drawn as the text it is, so a chart, its table and its hint draw any name through this.
 */
import { computed } from 'vue'

import { cutRuns, vTextRuns } from '@/shared/ui/textRuns.ts'
import type { TextRun } from '@/shared/ui/textRuns.ts'

const props = defineProps<{
  /** The whole name. */
  name: string
  /** The end of `name` that stays whole while the rest gives way, « · high». */
  end?: string
  /** Keep the suffix of each plain identifier on a stacked line. */
  keepEnds?: boolean
  /**
   * The name as the runs it is drawn in, where it holds a work item's title; `writtenText` of them
   * is `name`.
   */
  runs?: readonly TextRun[]
  /** A part a line, each cut at its own end. */
  stacked?: boolean
  /** The start never cut, the end beside it or under it. */
  whole?: boolean
}>()

/** What gives way: the name before its end, or null where the name has no end to keep. */
const start = computed(() =>
  props.end && props.name.length > props.end.length && props.name.endsWith(props.end)
    ? props.name.slice(0, -props.end.length)
    : null,
)

/** The runs of the part that gives way and of the end, where the name has runs and an end. */
const parts = computed(() =>
  props.runs && start.value !== null ? cutRuns(props.runs, start.value.length) : null,
)
/** Keep the last part of a name with its separator, as in «Field study 2» or «model-v2». */
function splitEnd(text: string) {
  const at = Math.max(text.lastIndexOf(' '), text.lastIndexOf('-'), text.lastIndexOf('_'))
  return at > 0 && text.slice(0, at).trim() !== '·'
    ? [text.slice(0, at), text.slice(at)]
    : [text, '']
}
</script>

<template>
  <span
    v-if="start !== null"
    class="pair-name"
    :class="{ 'pair-stacked': stacked, 'pair-whole': whole }"
    ><template v-if="parts"
      ><span
        v-text-runs="parts[0]"
        class="pair-start one-line" /><span
        v-text-runs="parts[1]"
        class="pair-end one-line" /></template
    ><template v-else-if="stacked && keepEnds && end"
      ><span
        v-for="([head, tail], index) in [splitEnd(start), splitEnd(end)]"
        :key="index"
        class="pair-line"
        ><span class="one-line">{{ head }}</span
        ><span class="pair-tail one-line">{{ tail }}</span></span
      ></template
    ><template v-else
      ><span class="pair-start one-line">{{ start }}</span
      ><span class="pair-end one-line">{{ end }}</span></template
    ></span
  >
  <span
    v-else-if="runs"
    v-text-runs="runs"
  />
  <template v-else>{{ name }}</template>
</template>

<style scoped>
/* As wide as the line at most, so its parts give way inside it rather than past its end. A line
   decoration does not reach into a box of its own, so it takes the host's: the underline of a
   name that opens something stays under both parts. */
.pair-name {
  display: inline-flex;
  vertical-align: top;
  max-inline-size: 100%;
  text-decoration: inherit;
}

.pair-start {
  flex: 0 1 auto;
}

/* Whole while the line can hold it beside the first part's ellipsis; its leading space is kept,
   which a line would drop at the start of a box of its own. */
.pair-end {
  flex: none;
  max-inline-size: calc(100% - 1em);
  white-space: pre;
}

/* The start whole on its line; the end takes what the line leaves, cut at its end. */
.pair-whole {
  & .pair-start {
    flex: none;
    overflow: visible;
    text-overflow: clip;
  }

  & .pair-end {
    flex: 0 1 auto;
    min-inline-size: 0;
    max-inline-size: none;
  }
}

/* A part a line, the whole width each; the end's leading space falls at its line's start and
   collapses there. */
.pair-stacked {
  display: flex;
  flex-direction: column;

  & .pair-end {
    max-inline-size: 100%;
    white-space: nowrap;
  }
}

.pair-line {
  display: flex;
}

.pair-tail {
  flex: none;
  max-inline-size: calc(100% - 2em);
  white-space: pre;
}
</style>
