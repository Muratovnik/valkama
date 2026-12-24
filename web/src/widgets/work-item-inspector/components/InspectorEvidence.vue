<script setup lang="ts">
/**
 * What is attached to the item as evidence of its work: the plan anchor it was raised from, then
 * its links, its sessions (`AttachedRefs`) and its commits (`InspectorCommits`), each kind named
 * once over its rows. The memory records attached to it stand in «Память» alone
 * (`InspectorMemory`): listed here too, one record was read twice. The heading counts what was
 * attached, and the plan anchor is not. Agents attach it all, so an item with none shows no
 * section: a heading over two lines saying so offered a reader nothing to do.
 */
import { computed, onDeactivated, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AttachedRefs from '@/widgets/work-item-inspector/components/AttachedRefs.vue'
import InspectorCommits from '@/widgets/work-item-inspector/components/InspectorCommits.vue'

import { checkPlanSection, planSection } from '@/entities/project-document/planSection.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { sourceDocument } from '@/shared/lib/textReferences.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ item: WorkItem; space?: string; suspended?: boolean }>()
const { t } = useI18n()

const commits = computed(() => props.item.commits ?? [])
const links = computed(() => props.item.refs.filter((entry) => entry.kind === 'url'))
const sessions = computed(() => props.item.refs.filter((entry) => entry.kind === 'session'))
const count = computed(() => links.value.length + sessions.value.length + commits.value.length)
/** A plan anchor alone is not counted: a nought beside the heading would say nothing is here. */
const total = computed(() => count.value || '')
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

const checking = computed(() => result.value === 'checking')
const sectionStatus = computed(() =>
  result.value ? t(`documentLinks.sectionCheck.${result.value}`) : '',
)
</script>

<template>
  <section
    v-if="any"
    class="evidence"
  >
    <SectionHeader
      :title="t('workItem.refs')"
      :count="total"
    />
    <div
      v-if="item.source"
      class="plan-source"
    >
      <div class="source-heading">
        <h4 class="source-title">{{ t('workItem.source') }}</h4>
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
      <span class="source-value"><RichInlines :nodes="sourceNodes" /></span>
      <span
        v-if="section"
        class="source-status"
        aria-live="polite"
      >
        {{ sectionStatus }}
      </span>
    </div>
    <AttachedRefs
      v-if="links.length"
      :refs="links"
      :kind="t('workItem.refLinks')"
    />
    <AttachedRefs
      v-if="sessions.length"
      :refs="sessions"
      :kind="t('workItem.refSessions')"
    />
    <InspectorCommits
      v-if="commits.length"
      :commits="commits"
      :unmerged="item.unmerged_work"
    />
  </section>
</template>

<style scoped>
.evidence {
  display: grid;
  gap: var(--space-heading-content);
}

.plan-source {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

.source-heading {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
}

.source-title {
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.source-value {
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.source-status {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;

  &:empty {
    display: none;
  }
}
</style>
