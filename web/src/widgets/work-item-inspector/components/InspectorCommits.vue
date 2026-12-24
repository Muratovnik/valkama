<script setup lang="ts">
/**
 * The commits attached to an item, in «Связи» under its evidence, newest first as the record
 * lists them.
 *
 * A commit reads by its subject, which opens what git says of it (`InspectorCommitPeek`); under
 * it stand its repository and hash, the pair that finds it, when it was committed, and a mark
 * where it was attached by hand: the server
 * attaches a commit itself when an agent's session makes one, which is the norm and says
 * nothing; one attached by hand is a person's or an agent's claim, and reads as one. A commit an
 * earlier holder left off the main branch says so, with the branch it is on (`unmerged`).
 *
 * Each row carries `data-commit`, its hash, and `data-attached`, who attached it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCommitPeek } from '@/widgets/work-item-inspector/utils/commitPeek.ts'
import { commitName } from '@/widgets/work-item-inspector/utils/commitWords.ts'
import type { AttachedCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  commits: readonly AttachedCommit[]
  unmerged?: WorkItem['unmerged_work']
}>()
const { t } = useI18n()
const peek = useCommitPeek()

const when = useMoment()
const leftOff = computed(
  () => new Map(props.unmerged?.commits.map((commit) => [commit.hash, commit])),
)
function leftWords(hash: string) {
  const left = leftOff.value.get(hash)
  if (!left) return ''
  const names = left.branches.join(', ')
  const off = t('commits.off', { main: left.main })
  return names ? `${off} · ${t('commits.branches', { names }, left.branches.length)}` : off
}
</script>

<template>
  <div class="commits">
    <h4 class="commits-label">{{ t('commits.many') }}</h4>
    <ul class="commit-list">
      <li
        v-for="commit in commits"
        :key="`${commit.repository ?? ''}:${commit.hash}`"
        class="commit-row"
        :data-commit="commit.hash"
        :data-attached="commit.attached_by"
      >
        <VButton
          class="commit-name"
          variant="text"
          size="inline"
          flush
          @click="peek(commit)"
        >
          <span class="commit-subject text-link">{{ commit.subject || commitName(commit) }}</span>
        </VButton>
        <span class="commit-meta">
          <span class="commit-hash">{{ commitName(commit) }}</span>
          <span v-if="commit.committed_at">{{ when(commit.committed_at) }}</span>
          <span v-if="commit.attached_by === 'manual'">{{ t('commits.manual') }}</span>
          <span
            v-if="leftWords(commit.hash)"
            data-unmerged
            >{{ leftWords(commit.hash) }}</span
          >
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.commits {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.commits-label {
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

.commit-list {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.commit-row {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

.commit-name {
  justify-self: start;
  max-width: 100%;
}

.commit-subject {
  color: var(--color-text);
  font: var(--font-line);
  text-align: start;
  overflow-wrap: anywhere;
  white-space: normal;
}

.commit-hash {
  font-family: var(--font-family-mono);
}

/* The name, the time and the mark, each kept whole; the line wraps between them. */
.commit-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}
</style>
