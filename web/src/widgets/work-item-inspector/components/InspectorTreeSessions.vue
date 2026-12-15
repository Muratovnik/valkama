<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { agentRowGroups } from '@/widgets/work-item-inspector/utils/agentUsage.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import { useSessionLabel } from '@/shared/lib/sessionReading.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ ownKeys: ReadonlySet<string> }>()
const { t } = useI18n()
const usage = injectInspectorUsage()
const label = useSessionLabel()

// A whole-tree answer has run identities but no evidence tying any one
// of them to an individual child card. Do not assign them to this card.
const groups = computed(() => {
  const tree = usage?.read.usage.value
  if (!usage?.isContainer.value || tree?.scope !== 'tree') return []
  return agentRowGroups([], tree.agents, label).flatMap(({ session, shortSession, rows }) => {
    const extra = rows.filter(({ key }) => !props.ownKeys.has(key))
    if (!extra.length) return []
    const children = extra.filter(({ childId }) => childId)
    return [{ session, shortSession, children }]
  })
})
const summary = computed(() =>
  t(props.ownKeys.size ? 'workItem.agents.treeSessions' : 'workItem.agents.treeRuns', {
    count: groups.value.length,
  }),
)
const chosen = ref<boolean>()
const shown = computed({
  get: () => chosen.value ?? props.ownKeys.size === 0,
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
        <span>{{ t('reference.session') }}</span>
        <TranscriptAction
          :session="group.session"
          :short-id="group.shortSession"
        />
        <SessionCopy :session="group.session" />
        <span
          v-for="row in group.children"
          :key="row.key"
          class="tree-agent"
        >
          {{ t('transcript.subagent') }}
          <TranscriptAction
            :session="group.session"
            :agent="row.childId"
            :short-id="row.shortId"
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
