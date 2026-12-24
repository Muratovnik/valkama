<script setup lang="ts">
/**
 * One part of the cards that disagree with their code (`VolumesUnlanded`), as a
 * table: a card's rows together — its number, which opens it as a number does elsewhere on the
 * page, its title and when it closed — beside each commit that did not arrive, with its
 * repository, and the branches that hold it. A commit whose branch was deleted says it is on none.
 * An open card says since when nobody touched it instead, and its commits are on the main branch.
 * How the table stands in its frame is the list's to say (`data-fit` on its root), one step for
 * both parts, so their columns stand alike.
 *
 * A card's body carries `data-unlanded`, its number, and a commit's row `data-commit`, its hash.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import type { ReferenceLink } from '@/shared/lib/referenceLinks.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'

type Item = UnlandedWork['items'][number] | UnlandedWork['still_open']['items'][number]
type Commit = Item['commits'][number]

const props = withDefaults(
  defineProps<{
    items: Item[]
    /** What the table shows, said to a screen reader. */
    label: string
    /** What stands in the place of a table with no cards. */
    words?: { empty: string; emptyDescription?: string }
  }>(),
  { words: () => ({ empty: '' }) },
)

const { n, t } = useI18n()
const moment = useMoment()
const resolve = useReferenceLinks()

/** How much of a hash a row shows. */
const SHORT = 8

function branchWords(commit: Commit): string[] {
  if (!('branches' in commit)) return [commit.main]
  const more = commit.branches_total - commit.branches.length
  if (!commit.branches_total) return [t('volumes.unlanded.noBranch')]
  return more
    ? [...commit.branches, t('volumes.unlanded.moreBranches', { count: n(more) })]
    : commit.branches
}

const rows = computed(() =>
  props.items.map((item) => ({
    item,
    link: resolve({ kind: 'work-item', value: item.reference }),
    since:
      'closed_at' in item
        ? t('volumes.unlanded.closed', { time: moment(item.closed_at) })
        : t('volumes.unlanded.stillOpen.touched', { time: moment(item.touched_at) }),
    commits: item.commits.map((commit) => ({
      hash: commit.hash,
      short: commit.hash.slice(0, SHORT),
      subject: commit.subject || t('volumes.unlanded.noSubject'),
      repository: commit.display_name ?? commit.repository,
      branches: branchWords(commit),
    })),
  })),
)

function follow(link: ReferenceLink, event: MouseEvent) {
  if (takeLinkPress(event)) link.open()
}
</script>

<template>
  <ChartTable
    :empty="!rows.length"
    :label="label"
    :words="words"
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
          <span class="chart-detail">{{ row.since }}</span>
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
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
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

/* The step stands on the list's root, outside this component. The classes are listed rather than
   put in an `:is()`: the build scopes that one by the root, and the rule reached no cell. */
[data-fit='stack'] {
  .volumes-unlanded-card,
  .volumes-unlanded-commit,
  .volumes-unlanded-branches {
    flex-basis: 100%;
  }
}
</style>
