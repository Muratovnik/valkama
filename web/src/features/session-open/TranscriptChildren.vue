<script setup lang="ts">
/** A separate scroll area for the children of the loaded part of this conversation. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ entries: readonly TranscriptEntry[] }>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t } = useI18n()

// A child can be mentioned more than once. Two agents can share their parent's session.
const children = computed(() => {
  const targets = new Map<string, { name: string; target: TranscriptTarget }>()
  for (const { child, name } of props.entries) {
    if (!child) continue
    const key = JSON.stringify([child.client, child.session_id, child.agent_id, child.via])
    if (!targets.has(key))
      targets.set(key, { name: name || t('transcript.subagent'), target: child })
  }
  return [...targets].map(([key, { name, target }]) => ({
    key,
    name,
    target,
    identity: target.agent_id || target.session_id,
  }))
})
function open(target: TranscriptTarget, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('child', target, event.currentTarget)
}
</script>

<template>
  <VDisclosure
    v-if="children.length"
    class="transcript-children"
    trailing
  >
    <template #summary>{{ t('transcript.children', { count: children.length }) }}</template>
    <ul class="transcript-children-list">
      <li
        v-for="{ key, name, target, identity } in children"
        :key="key"
        class="transcript-child-row"
      >
        <VButton
          class="transcript-child"
          variant="text"
          size="inline"
          :aria-label="`${name} · ${identity}`"
          @click="open(target, $event)"
        >
          <span
            v-tooltip.clipped="name"
            class="one-line"
            >{{ name }}</span
          >
          <span
            v-tooltip.clipped="identity"
            class="child-id one-line"
            >{{ identity }}</span
          >
        </VButton>
        <SessionCopy
          v-if="!target.agent_id"
          :session="target.session_id"
        />
      </li>
    </ul>
  </VDisclosure>
</template>

<style scoped>
.transcript-children {
  padding: var(--space-2) var(--space-dialog-inset);
}

.transcript-children-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  max-block-size: min(25dvh, 12rem);
  padding: var(--space-1);
  margin: 0;
  overflow: auto;
  overscroll-behavior: contain;
  list-style: none;
  scrollbar-gutter: stable;

  & .transcript-child-row {
    display: flex;
    gap: var(--space-1);
    align-items: center;
    min-width: 0;
  }
}

.transcript-child {
  flex: 1;
  justify-content: space-between;
  min-width: 0;

  & > .one-line {
    min-width: 0;
  }
}

.child-id {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 50%;
  color: var(--color-text-muted);
  font-family: var(--font-family-mono);
}
</style>
