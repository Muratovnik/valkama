<script setup lang="ts">
/**
 * The closed cards whose code is not on the main branch, opened from their number on the Volumes
 * page, the last closed first. Those closed in the last thirty days, which the number counts,
 * stand at the top; the ones closed earlier stand under them in a part of their own with its
 * count, folded until it is asked for, so old work is neither in the way nor left out. With no
 * recent card the list says so and points at that part. Between the two stand the cards that are
 * the other way round, open though their code is merged, when there are any. Each part is a table
 * of its cards (`VolumesUnlandedTable`), and all stand at one step in the frame (`useTableFit`, `data-fit` on
 * the root): columns where those fit, else a block a card.
 *
 * There is nothing to press but the cards and the fold: whether the code is still wanted is
 * decided on the card. Under the list stands what could not be compared at any date, by reason, so
 * a commit whose object is gone is neither called missing nor left out in silence.
 *
 * Its states are the shared panel's: the wait, a read that failed with its retry, and a list with
 * no cards. The part of the older cards is `data-region="unlanded-older"`, that of the open ones
 * `data-region="still-open"`.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import VolumesUnlandedTable from '@/pages/volumes/components/VolumesUnlandedTable.vue'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ state: PlatformUiState<UnlandedWork> }>()
const emit = defineEmits<{
  /** The read asked for again after it failed. */
  retry: []
}>()

const { n, t } = useI18n()

/** The cards of the read in their two parts, each with how many there are beyond those listed. */
const parts = computed(() => {
  const list = props.state.status === 'ready' ? props.state.payload : null
  if (!list) return null
  return {
    recent: { items: list.items.slice(0, list.recent), total: list.recent },
    older: { items: list.items.slice(list.recent), total: list.total - list.recent },
    stillOpen: list.still_open,
    unchecked: list.unchecked,
  }
})

/** What is said when a part is longer than one read lists. */
const mostWords = (part: { items: unknown[]; total: number }) =>
  part.total > part.items.length
    ? t('volumes.unlanded.most', { count: n(part.items.length), total: n(part.total) })
    : ''

const recentWords = computed(() => {
  const recent = parts.value?.recent
  if (!recent?.total) return ''
  return [
    t('volumes.unlanded.count', { count: n(recent.total) }, recent.total),
    mostWords(recent),
    t('volumes.unlanded.means'),
  ]
    .filter(Boolean)
    .join(' ')
})
const stillOpenWords = computed(() => {
  const open = parts.value?.stillOpen
  if (!open?.total) return ''
  const more =
    open.total > open.items.length &&
    t('volumes.unlanded.stillOpen.most', { count: n(open.items.length), total: n(open.total) })
  return [more, t('volumes.unlanded.stillOpen.means')].filter(Boolean).join(' ')
})
const emptyWords = computed(() =>
  parts.value?.older.total
    ? {
        empty: t('volumes.unlanded.emptyRecent'),
        emptyDescription: t('volumes.unlanded.olderBelow'),
      }
    : { empty: t('volumes.unlanded.empty') },
)
const unchecked = computed(() =>
  (parts.value?.unchecked ?? []).map(({ reason, items }) => ({
    reason,
    words: t(`volumes.unlanded.unchecked.${reason}`, { count: n(items) }, items),
  })),
)

const olderOpen = ref(false)
const root = ref<HTMLElement | null>(null)
/** Its columns while they fit the frame, a block a card where they do not. */
const fit = useTableFit(root, [parts, olderOpen], () => ({ steps: ['one'], otherwise: 'stack' }))
</script>

<template>
  <section
    ref="root"
    class="volumes-unlanded"
    :aria-label="t('volumes.unlanded.label')"
    :data-fit="fit"
  >
    <PlatformStatePanel
      outline="rows"
      :state="state"
      compact
      @retry="emit('retry')"
    >
      <template v-if="parts">
        <p
          v-if="recentWords"
          class="volumes-subheading"
        >
          {{ recentWords }}
        </p>
        <VolumesUnlandedTable
          :items="parts.recent.items"
          :label="t('volumes.unlanded.recent')"
          :words="emptyWords"
        />
        <section
          v-if="parts.stillOpen.total"
          class="volumes-unlanded-part"
          data-region="still-open"
          :aria-label="t('volumes.unlanded.stillOpen.label')"
        >
          <h3 class="volumes-unlanded-heading">
            {{ t('volumes.unlanded.stillOpen.count', { count: n(parts.stillOpen.total) }) }}
          </h3>
          <p class="volumes-subheading">{{ stillOpenWords }}</p>
          <VolumesUnlandedTable
            :items="parts.stillOpen.items"
            :label="t('volumes.unlanded.stillOpen.label')"
          />
        </section>
        <VDisclosure
          v-if="parts.older.total"
          v-model:open="olderOpen"
          data-region="unlanded-older"
          heading="h3"
        >
          <template #summary>
            {{ t('volumes.unlanded.older', { count: n(parts.older.total) }) }}
          </template>
          <p
            v-if="mostWords(parts.older)"
            class="volumes-subheading"
          >
            {{ mostWords(parts.older) }}
          </p>
          <VolumesUnlandedTable
            v-if="parts.older.items.length"
            :items="parts.older.items"
            :label="t('volumes.unlanded.olderLabel')"
          />
        </VDisclosure>
      </template>
      <div
        v-if="unchecked.length"
        class="volumes-unlanded-unchecked"
      >
        <h3 class="volumes-subheading">{{ t('volumes.unlanded.unchecked.label') }}</h3>
        <ul class="volumes-unlanded-reasons">
          <li
            v-for="line in unchecked"
            :key="line.reason"
            :data-reason="line.reason"
          >
            {{ line.words }}
          </li>
        </ul>
      </div>
    </PlatformStatePanel>
  </section>
</template>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
/* The dialog gives the list its whole height, which a short one leaves empty under it, and the
   ground its tables' kept column is laid on. The list is the dialog's scroller, one for both
   parts: each row takes its whole height, where the tables' frames would share the dialog's out
   and cut one another. It reaches over the dialog's inset and keeps it as its own, so the scroll
   bar stands at the dialog's edge and no focus ring is cut. */
.volumes-unlanded {
  --color-chart-table-ground: var(--color-surface);

  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: max-content;
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  padding: var(--space-dialog-inset);
  padding-inline-end: calc(var(--space-dialog-inset) - var(--size-scrollbar));
  margin: calc(-1 * var(--space-dialog-inset));
  overflow-y: auto;
  scrollbar-gutter: stable;
  scroll-padding-block: var(--space-2);
}

.volumes-unlanded-part {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.volumes-unlanded-heading {
  margin: 0;
  font: var(--font-label);
}

.volumes-unlanded-unchecked {
  display: grid;
  gap: var(--space-1);
}

.volumes-unlanded-reasons {
  padding: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  list-style: none;
}
</style>
