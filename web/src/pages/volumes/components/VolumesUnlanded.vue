<script setup lang="ts">
/**
 * The closed cards whose code is not on the main branch, opened from their number on the Volumes
 * page: a card's rows together, the last closed first — its number, which opens it as a number
 * does elsewhere on the page, its title and when it closed — beside each commit that did not
 * arrive, with its repository, and the branches that hold it. A commit whose branch was deleted
 * says it is on none. Where those columns do not fit the frame (`useTableFit`, `data-fit` on the
 * root), a card stands as a block: its own words, then each commit over its branches.
 *
 * There is nothing to press but the card: whether the code is still wanted is decided there. Under
 * the list stands what could not be compared, by reason, so a commit whose object is gone is
 * neither called missing nor left out in silence.
 *
 * Its states are the shared panel's: the wait, a read that failed with its retry, and a list with
 * no cards. A card's body carries `data-unlanded`, its number, and a commit's row `data-commit`,
 * its hash.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import type { ReferenceLink } from '@/shared/lib/referenceLinks.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'

const props = defineProps<{ state: PlatformUiState<UnlandedWork> }>()
const emit = defineEmits<{
  /** The read asked for again after it failed. */
  retry: []
}>()

const { d, n, t } = useI18n()
const resolve = useReferenceLinks()

/** How much of a hash a row shows. */
const SHORT = 8

const list = computed(() => (props.state.status === 'ready' ? props.state.payload : null))

type Commit = UnlandedWork['items'][number]['commits'][number]

function branchWords(commit: Commit): string[] {
  const more = commit.branches_total - commit.branches.length
  if (!commit.branches_total) return [t('volumes.unlanded.noBranch')]
  return more
    ? [...commit.branches, t('volumes.unlanded.moreBranches', { count: n(more) })]
    : commit.branches
}

const rows = computed(() =>
  (list.value?.items ?? []).map((item) => ({
    item,
    link: resolve({ kind: 'work-item', value: item.reference }),
    closed: t('volumes.unlanded.closed', { time: d(new Date(item.closed_at), 'moment') }),
    commits: item.commits.map((commit) => ({
      hash: commit.hash,
      short: commit.hash.slice(0, SHORT),
      subject: commit.subject || t('volumes.unlanded.noSubject'),
      repository: commit.display_name ?? commit.repository,
      branches: branchWords(commit),
    })),
  })),
)

/** What the list says over its rows: how many, and that only the last closed are shown. */
const countWords = computed(() => {
  const shown = list.value
  if (!shown) return ''
  return shown.total > shown.items.length
    ? t('volumes.unlanded.most', { count: n(shown.items.length), total: n(shown.total) })
    : t('volumes.unlanded.count', { count: n(shown.total) }, shown.total)
})
const unchecked = computed(() =>
  (list.value?.unchecked ?? []).map(({ reason, items }) => ({
    reason,
    words: t(`volumes.unlanded.unchecked.${reason}`, { count: n(items) }, items),
  })),
)
const emptyWords = computed(() => ({ empty: t('volumes.unlanded.empty') }))

function follow(link: ReferenceLink, event: MouseEvent) {
  if (takeLinkPress(event)) link.open()
}

const root = ref<HTMLElement | null>(null)
/** Its columns while they fit the frame, a block a card where they do not. */
const fit = useTableFit(root, [() => rows.value], () => ({ steps: ['one'], otherwise: 'stack' }))
</script>

<template>
  <section
    ref="root"
    class="volumes-unlanded"
    :aria-label="t('volumes.unlanded.label')"
    :data-fit="fit"
  >
    <PlatformStatePanel
      :state="state"
      compact
      @retry="emit('retry')"
    >
      <p
        v-if="rows.length"
        class="volumes-subheading"
      >
        {{ countWords }}. {{ t('volumes.unlanded.means') }}
      </p>
      <ChartTable
        :empty="!rows.length"
        :label="t('volumes.unlanded.label')"
        :words="emptyWords"
      >
        <thead class="volumes-stack-head">
          <tr>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.unlanded.card') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.unlanded.commit') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.unlanded.branch') }}
            </th>
          </tr>
        </thead>
        <tbody
          v-for="row in rows"
          :key="row.item.reference"
          class="volumes-stack-body"
          :data-unlanded="row.item.reference"
        >
          <tr
            v-for="(commit, at) in row.commits"
            :key="`${commit.repository}:${commit.hash}`"
            class="volumes-stack-row"
            :data-commit="commit.hash"
          >
            <th
              v-if="at === 0"
              scope="rowgroup"
              class="chart-cell chart-name volumes-unlanded-card"
              :rowspan="row.commits.length"
            >
              <a
                v-if="row.link?.href"
                class="chart-press"
                :href="row.link.href"
                :aria-label="t('volumes.unlanded.open', { reference: row.item.reference })"
                @click="(event) => row.link && follow(row.link, event)"
                @auxclick="(event) => row.link && follow(row.link, event)"
                >{{ row.item.reference }}</a
              >
              <template v-else>{{ row.item.reference }}</template>
              <span
                v-work-item-title="row.item.title"
                class="volumes-unlanded-title"
              />
              <span class="chart-detail">{{ row.closed }}</span>
            </th>
            <td class="chart-cell volumes-unlanded-commit">
              <span class="volumes-unlanded-hash">{{ commit.short }}</span>
              {{ commit.subject }}
              <span class="chart-detail">{{ commit.repository }}</span>
            </td>
            <td class="chart-cell volumes-unlanded-branches">
              <span
                v-for="branch in commit.branches"
                :key="branch"
                class="volumes-unlanded-branch"
                >{{ branch }}</span
              >
            </td>
          </tr>
        </tbody>
      </ChartTable>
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

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
/* The dialog gives the list its whole height, which a short one leaves empty under it, and the
   ground its table's kept column is laid on. */
.volumes-unlanded {
  --color-chart-table-ground: var(--color-surface);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
}

/* A card's words and a commit's share the room; each keeps a line of a few words before the
   columns give way to blocks. */
.volumes-unlanded-card,
.volumes-unlanded-commit {
  vertical-align: top;
  inline-size: 40%;
  min-inline-size: 14rem;
}

.volumes-unlanded-title {
  display: block;
  overflow-wrap: anywhere;
}

.volumes-unlanded-hash {
  font-family: var(--font-family-mono);
}

/* A branch's name has no spaces to break at, so a long one breaks where the column ends. */
.volumes-unlanded-branches {
  vertical-align: top;
  min-inline-size: 10rem;
}

.volumes-unlanded-branch {
  display: block;
  overflow-wrap: anywhere;
}

.volumes-unlanded[data-fit='stack'] {
  & :is(.volumes-unlanded-card, .volumes-unlanded-commit, .volumes-unlanded-branches) {
    flex-basis: 100%;
  }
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
