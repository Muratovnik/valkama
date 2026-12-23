<script setup lang="ts">
/**
 * What is attached to the item as evidence of its work — sessions, memory records, links —
 * with the plan anchor it was raised from first, each with who attached it and when, then
 * its commits (`InspectorCommits`). The heading counts attachments separately from the plan anchor.
 */
import { computed, onDeactivated, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCommits from '@/widgets/work-item-inspector/components/InspectorCommits.vue'
import InspectorMemoryLink from '@/widgets/work-item-inspector/components/InspectorMemoryLink.vue'

import OpenAction from '@/features/session-open/OpenAction.vue'

import { checkPlanSection, planSection } from '@/entities/project-document/planSection.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName } from '@/shared/lib/actor.ts'
import { safeHref } from '@/shared/lib/richText.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { sourceDocument } from '@/shared/lib/textReferences.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ item: WorkItem; space?: string; suspended?: boolean }>()
const { t, d } = useI18n()

const commits = computed(() => props.item.commits ?? [])
const count = computed(() => props.item.refs.length + commits.value.length)
const sessionCount = computed(
  () => props.item.refs.filter((entry) => entry.kind === 'session').length,
)
const attached = computed(() => {
  if (!count.value) return ''
  const total = t('workItem.attachments', { count: count.value })
  return sessionCount.value
    ? t('workItem.withSessions', { total, sessions: sessionCount.value })
    : total
})
const any = computed(() => count.value > 0 || Boolean(props.item.source))

/**
 * The plan anchor is one of the item's references, so its whole path stands
 * here with them, a link of the card's own layer; the head offers it only as an
 * icon. It is drawn as written rather than parsed, because Markdown would read a
 * backslash or an underscore in a path as its own. A value that holds no path is text.
 */
const sourceNodes = computed<RichInline[]>(() => {
  const reference = sourceDocument(props.item.source)
  return reference
    ? [{ kind: 'reference', code: false, reference }]
    : [{ kind: 'text', text: props.item.source }]
})

/** A label names what was attached. The saved address determines where it opens. */
function urlNodes(reference: WorkItem['refs'][number]): RichInline[] {
  const words: RichInline[] = [{ kind: 'text', text: reference.label || reference.value }]
  const href = safeHref(reference.value)
  return href ? [{ kind: 'link', href, children: words }] : words
}

const section = computed(() => planSection(props.item.source))
const result = ref<Awaited<ReturnType<typeof checkPlanSection>> | 'checking' | null>(null)
let active: AbortController | null = null
function resetCheck() {
  active?.abort()
  active = null
  result.value = null
}
watch(
  [
    () => props.space,
    () => props.item.work_item_id,
    () => props.item.source,
    () => props.suspended,
  ],
  resetCheck,
)
onDeactivated(resetCheck)
onScopeDispose(resetCheck)

async function checkSource() {
  if (!section.value || active) return
  const controller = new AbortController()
  active = controller
  result.value = 'checking'
  try {
    const answer = await checkPlanSection(section.value, props.space, controller.signal)
    if (!controller.signal.aborted) result.value = answer
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    if (active === controller) active = null
  }
}

function when(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? value : d(date, 'activity')
}
const checking = computed(() => result.value === 'checking')
const sectionStatus = computed(() =>
  result.value ? t(`documentLinks.sectionCheck.${result.value}`) : '',
)
</script>

<template>
  <section class="evidence">
    <SectionHeader
      :title="t('workItem.refs')"
      :count="attached"
    />
    <ul
      v-if="item.refs.length || item.source"
      class="ref-list"
    >
      <li
        v-if="item.source"
        class="ref-row"
      >
        <div class="source-heading">
          <span class="ref-kind">{{ t('workItem.source') }}</span>
          <VButton
            v-if="section"
            class="source-check"
            variant="text"
            size="inline"
            :aria-disabled="checking"
            @click="checkSource"
            >{{ t('documentLinks.sectionCheck.action') }}</VButton
          >
        </div>
        <span class="ref-value"><RichInlines :nodes="sourceNodes" /></span>
        <span
          v-if="section"
          class="ref-meta"
          aria-live="polite"
        >
          {{ sectionStatus }}
        </span>
      </li>
      <li
        v-for="reference in item.refs"
        :key="`${reference.kind}-${reference.value}-${reference.at}`"
        class="ref-row"
      >
        <span class="ref-kind">{{ t(`reference.${reference.kind}`) }}</span>
        <OpenAction
          v-if="reference.kind === 'session'"
          class="ref-session"
          :session="reference.value"
          :name="reference.label || reference.value"
          :detail="reference.value"
        />
        <InspectorMemoryLink
          v-else-if="reference.kind === 'memory'"
          :label="reference.label"
          :value="reference.value"
          attached
        />
        <span
          v-else
          class="ref-value"
          ><RichInlines :nodes="urlNodes(reference)"
        /></span>
        <span class="ref-meta">{{
          t('workItem.refAttached', {
            author: actorName(reference.author),
            at: when(reference.at),
          })
        }}</span>
      </li>
    </ul>
    <InspectorCommits
      v-if="commits.length"
      :commits="commits"
    />
    <DataEmptyState
      v-if="!any"
      :title="t('workItem.noRefs')"
      :description="t('workItem.refsIntro')"
      inline
    />
  </section>
</template>

<style scoped>
.evidence {
  display: grid;
  gap: var(--space-heading-content);
}

.ref-list {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.ref-row {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

.ref-kind {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.source-heading {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
}

.ref-meta:empty {
  display: none;
}

.ref-session {
  --space-holder-read-inset: var(--space-fill-inset);

  justify-self: start;
}

.ref-value {
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.ref-meta {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
