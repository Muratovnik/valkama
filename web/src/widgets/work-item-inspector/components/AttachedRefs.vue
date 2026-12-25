<script setup lang="ts">
/**
 * References of one kind attached to an item: what each is called, which opens it, and who
 * attached it and when under that, as a commit's row reads.
 *
 * The kind is said once over them (`kind`), and a list that is a section of its own leaves it to
 * the section's heading. A record is called by its label: its id says nothing to a reader and
 * stands in the window the name opens, or in the row where nothing here opens it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { parseRichInline, safeHref, unlinked } from '@/shared/lib/richText.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { wholeReference } from '@/shared/lib/textReferences.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'

type Ref = WorkItem['refs'][number]

const props = withDefaults(defineProps<{ refs: readonly Ref[]; kind?: string }>(), {
  kind: undefined,
})
const { t } = useI18n()
const { holderInLine } = useSessionNames()
const when = useMoment()
const resolve = useReferenceLinks()

function recordNodes({ label, value }: Ref): RichInline[] {
  const words = label && label !== value ? unlinked(parseRichInline(label)) : undefined
  const reference = wholeReference(value)
  return reference?.kind === 'memory' && reference.value === value
    ? [{ kind: 'reference', caption: words, code: false, reference }]
    : (words ?? [{ kind: 'text', text: value }])
}

/** A label names what was attached. The saved address determines where it opens. */
function addressNodes({ label, value }: Ref): RichInline[] {
  const words: RichInline[] = [{ kind: 'text', text: label || value }]
  const href = safeHref(value)
  return href ? [{ kind: 'link', href, children: words }] : words
}

/** The id of a record that opens nothing here, by which it is found elsewhere. */
function idOf({ kind, label, value }: Ref) {
  if (kind !== 'memory' || !label || label === value) return ''
  const reference = wholeReference(value)
  return reference && resolve(reference) ? '' : value
}

const rows = computed(() =>
  props.refs.map((entry) => ({
    ...entry,
    key: `${entry.kind}-${entry.value}-${entry.at}`,
    nodes: entry.kind === 'memory' ? recordNodes(entry) : addressNodes(entry),
    id: idOf(entry),
    attached: t('workItem.refAttached', { author: holderInLine(entry.author), at: when(entry.at) }),
  })),
)
</script>

<template>
  <div class="attached-refs">
    <h4
      v-if="kind"
      class="attached-kind"
    >
      {{ kind }}
    </h4>
    <ul class="attached-list">
      <li
        v-for="row in rows"
        :key="row.key"
        class="attached-row"
        :data-attached-ref="row.kind"
      >
        <SessionLink
          v-if="row.kind === 'session'"
          class="attached-name"
          :session="row.value"
          :fallback="row.label"
        />
        <span
          v-else
          class="attached-name"
          ><RichInlines :nodes="row.nodes"
        /></span>
        <span
          v-if="row.id"
          class="attached-meta"
          >{{ row.id }}</span
        >
        <span class="attached-meta">{{ row.attached }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.attached-refs {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.attached-kind {
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.attached-list {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.attached-row {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

.attached-name {
  color: var(--color-text);
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.attached-meta {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
