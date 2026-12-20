<script setup lang="ts">
/**
 * An item and its paths to other work. Each list names the item and the relationship
 * so a reader can follow a branch even without seeing the lines. A long branch keeps
 * its first six neighbours in view and shares its fold with the card's Back history.
 */
import { useI18n } from 'vue-i18n'

import type { RelationNode } from '@/widgets/work-item-inspector/utils/relationMap.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import VButton from '@/shared/ui/VButton.vue'

defineProps<{ current: string; node: RelationNode }>()
const emit = defineEmits<{ open: [reference: string] }>()
const opened = defineModel<Record<string, boolean>>('opened', { required: true })
const { t } = useI18n()
const LIMIT = 6
type Branch = RelationNode['branches'][number]
function label(branch: Branch) {
  return branch.relations
    .map((relation) => {
      if (relation === 'contains' || relation === 'partOf') return t(`workItem.chain.${relation}`)
      if (relation === 'blocks.incoming') return t('workItem.chain.blockedBy')
      return t(`workItem.relation.${relation}`)
    })
    .join(' · ')
}
function shown(branch: Branch) {
  return opened.value[branch.key]
    ? branch.children
    : branch.children.filter((child, index) => !foldable(child, index))
}
function foldable(child: RelationNode, index: number) {
  return index >= LIMIT && !child.branches.length
}
function canFold(branch: Branch) {
  return branch.children.some((child, index) => foldable(child, index))
}
function toggleName(branch: Branch) {
  return opened.value[branch.key]
    ? t('workItem.chain.showFewer')
    : t('workItem.chain.showAll', { count: branch.children.length })
}
</script>

<template>
  <li class="node">
    <div class="node-head">
      <strong
        v-if="node.reference === current"
        class="current"
        aria-current="true"
        >{{ current }}</strong
      >
      <template v-else>
        <VButton
          variant="ghost"
          size="inline"
          class="reference"
          :data-open-reference="node.reference"
          @click="emit('open', node.reference)"
          >{{ node.reference }}</VButton
        >
        <span
          v-if="node.title"
          v-work-item-title="node.title"
          class="node-title"
        />
      </template>
    </div>
    <div
      v-for="branch in node.branches"
      :key="branch.key"
      class="branch"
    >
      <div class="branch-head">
        <span aria-hidden="true">{{ label(branch) }}</span>
        <VButton
          v-if="canFold(branch)"
          variant="text"
          size="inline"
          :aria-description="`${node.reference} · ${label(branch)}`"
          :aria-expanded="!!opened[branch.key]"
          @click="opened = { ...opened, [branch.key]: !opened[branch.key] }"
        >
          {{ toggleName(branch) }}
        </VButton>
      </div>
      <ul
        class="neighbours"
        :aria-label="`${node.reference} · ${label(branch)}`"
      >
        <RelationBranch
          v-for="child in shown(branch)"
          :key="child.reference"
          v-model:opened="opened"
          class="neighbour"
          :node="child"
          :current="current"
          @open="emit('open', $event)"
        />
      </ul>
    </div>
  </li>
</template>

<style scoped>
.node {
  min-width: 0;
  font: var(--font-note);
  overflow-wrap: anywhere;
}

.node-head,
.branch-head {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-half) var(--space-2);
  align-items: center;
  min-height: var(--size-control-inline);
}

.current {
  font: var(--font-group-title);
}

.node-head .reference {
  max-width: 100%;
  white-space: normal;
}

.node-title {
  flex: 1 1 12ch;
  min-width: 0;
}

.branch {
  position: relative;
  padding-inline-start: var(--space-5);
}

.branch-head {
  color: var(--color-text-muted);
  font: var(--font-group-heading);
}

.neighbours {
  padding: 0;
  margin: 0;
  list-style: none;
}

.neighbour {
  position: relative;
  padding-block: var(--space-half);
}

/* The rail starts below the parent, crosses each label and ends at the centre
   of the last child's reference, even if its title continues on another line. */
.branch-head::before,
.neighbour::before,
.branch:not(:last-child)::after,
.neighbour:not(:last-child)::after {
  content: '';
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: calc(-1 * var(--space-3));
  width: var(--space-2);
  height: 100%;
  border-inline-start: var(--space-hair) solid var(--color-graph-line-muted);
}

.branch:not(:last-child)::after {
  inset-inline-start: var(--space-2);
}

.neighbour::before {
  height: calc(var(--size-control-inline) / 2 + var(--space-half));
  border-block-end: var(--space-hair) solid var(--color-graph-line-muted);
}
</style>
