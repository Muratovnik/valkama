<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AgentSessionLink from '@/widgets/work-item-inspector/components/AgentSessionLink.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import { agentRowGroups, sessionRoster } from '@/widgets/work-item-inspector/utils/agentUsage.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { isEstimated, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import { useSessionLabel } from '@/shared/lib/sessionReading.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ ownKeys: ReadonlySet<string>; analytics?: boolean }>()
const { t } = useI18n()
const usage = injectInspectorUsage()
const { figures } = useUsageWords()
const label = useSessionLabel()

// A whole-tree answer has run identities but no evidence tying any one
// of them to an individual child card. Do not assign them to this card.
const groups = computed(() => {
  const tree = usage?.read.usage.value
  if (!usage?.isContainer.value || tree?.scope !== 'tree') return []
  return agentRowGroups([], tree.agents, label).flatMap(({ session, shortSession, rows }) => {
    const extra = props.analytics ? rows : rows.filter(({ key }) => !props.ownKeys.has(key))
    if (!extra.length) return []
    const roster = sessionRoster(extra, props.analytics)
    const children = roster.rows.map((row) => ({
      ...row,
      role: t(row.childId ? 'transcript.subagent' : 'workItem.usage.role.main'),
      facts: props.analytics && row.spent ? figures(row.spent, isEstimated(tree)) : [],
    }))
    return [{ session, shortSession, heading: t(roster.heading), children }]
  })
})
const summary = computed(() => {
  if (props.analytics) return t('workItem.usage.treeShares')
  return t(props.ownKeys.size ? 'workItem.agents.treeSessions' : 'workItem.agents.treeRuns')
})
const chosen = ref<boolean>()
const shown = computed({
  get: () => chosen.value ?? (!props.analytics && props.ownKeys.size === 0),
  set: (value: boolean) => {
    chosen.value = value
  },
})
</script>
<template>
  <VDisclosure
    v-if="groups.length"
    v-model:open="shown"
    class="tree-sessions"
  >
    <template #summary>{{ summary }}</template>
    <ul
      v-if="shown"
      class="session-list"
    >
      <li
        v-for="group in groups"
        :key="group.session"
        class="tree-session"
      >
        <AgentSessionLink
          :heading="group.heading"
          :session="group.session"
          :short-id="group.shortSession"
        />
        <span
          v-for="row in group.children"
          :key="row.key"
          class="tree-agent"
        >
          {{ row.role }}
          <TranscriptAction
            v-if="row.childId"
            :session="group.session"
            :agent="row.childId"
            :short-id="row.shortId"
          />
          <UsageFacts
            v-if="analytics"
            :facts="row.facts"
          />
        </span>
      </li>
    </ul>
  </VDisclosure>
</template>
<style scoped>
.tree-sessions {
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.session-list {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.tree-session,
.tree-agent {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tree-agent {
  flex-basis: 100%;
  padding-inline-start: var(--space-4);
}
</style>
