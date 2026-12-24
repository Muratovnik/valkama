<script setup lang="ts">
/**
 * The commits a session made that no card holds, opened from their number on the Volumes page:
 * one row each, the newest first — its hash, its subject, the repository, the conversation and when it
 * was committed — read for the page's scope (`readUnattachedCommits`): a project's commits, a
 * space's projects', or every commit of the store at the top. Where those columns do not fit the
 * frame (`useTableFit`, `data-fit` on the root), each commit stands as a block of its own: the hash
 * and the subject on its first line, the repository under them, then the session and the time. As
 * columns on a phone, the repository's name ran past the frame's edge mid-word.
 *
 * A row's «Attach to a card» stands under its subject, the column read first after the hash; in a
 * column of its own at the row's end it stood past the frame at 1280px in Russian and far past a
 * phone's. It opens a line
 * under the row where the card is found by its number or the
 * words of its title (`SearchCombobox`, `useCardSearch`), in the page's space or in any space at
 * the top, closed cards too, since a commit belongs to whichever card it was made for. «Attach»
 * writes the module's action, the person's attach (`attachCommit`): the commit leaves the list, it
 * is said aloud, and the page reads its numbers again; the focus its row held goes to the list
 * itself (`data-focus-return-section`), which has no title of its own. The page keeps the selection and
 * the pending write across a collapse and a period change (`useVolumesCommits`). A refusal keeps the
 * row and its line, with the server's reason under the field, and the control it was sent from
 * takes back the focus its wait took (`useFocusThroughWait`): the line is disabled while the
 * attach waits, and the browser drops focus from a control disabled under it to the page. Past
 * the most one read answers the list shows the newest and says how many there are.
 *
 * Its states are the shared panel's: the wait, a list that could not be read with its retry —
 * the number over it then says «—» (`unread`) — and «All commits are attached». Each row's body
 * carries `data-commit`, its hash.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { keyOf, SHORT } from '@/pages/volumes/composables/useVolumesCommits.ts'
import type { useVolumesCommits } from '@/pages/volumes/composables/useVolumesCommits.ts'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import { failureSentence } from '@/shared/lib/failureWords.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  commits: ReturnType<typeof useVolumesCommits>
}>()

const { n, t } = useI18n()

const moment = useMoment()

const {
  state,
  read,
  list,
  attaching,
  card,
  cards,
  options,
  choose: chooseCard,
  failure,
  sending,
  said,
  uncertain,
  startAttach,
  stopAttach,
  attach,
} = props.commits

/** The rows as drawn, with a refusal shown by its commit even when that editor is closed. */
const rows = computed(() =>
  (list.value?.items ?? []).map((commit) => {
    const key = keyOf(commit)
    const open = attaching.value === key
    return {
      commit,
      key,
      open,
      failure: failure(commit, open),
      repository: commit.display_name ?? commit.repository ?? t('volumes.commits.noRepository'),
      hash: commit.hash.slice(0, SHORT),
      time: commit.committed_at ? moment(commit.committed_at) : '',
      subject: commit.subject || t('volumes.commits.noSubject'),
    }
  }),
)

/** What the list says over its rows: how many, and that only the newest are shown. */
const countWords = computed(() => {
  const shown = list.value
  if (!shown) return ''
  return shown.total > shown.items.length
    ? t('volumes.commits.most', { count: n(shown.items.length), total: n(shown.total) })
    : t('volumes.commits.count', { count: n(shown.total) }, shown.total)
})

const statusClass = computed(() => (uncertain.value ? 'volumes-subheading' : 'visually-hidden'))
const sendWords = computed(() =>
  t(sending.value ? 'volumes.commits.attaching' : 'volumes.commits.send'),
)

const emptyWords = computed(() => ({ empty: t('volumes.commits.empty') }))

const root = ref<HTMLElement | null>(null)
useFocusThroughWait(
  () => root.value,
  () => sending.value,
)
/** Its columns while they fit the frame, a block a commit where they do not. */
const fit = useTableFit(root, [() => rows.value], () => ({ steps: ['one'], otherwise: 'stack' }))
</script>

<template>
  <section
    ref="root"
    class="volumes-commits"
    :aria-label="t('volumes.commits.label')"
    :data-fit="fit"
    data-focus-return-section
  >
    <p
      role="status"
      :class="statusClass"
    >
      {{ said }}
    </p>
    <PlatformStatePanel
      outline="rows"
      :state="state"
      compact
      @retry="read"
    >
      <p class="volumes-subheading">{{ countWords }}</p>
      <ChartTable
        :empty="!rows.length"
        :label="t('volumes.commits.label')"
        :words="emptyWords"
        data-hint-walk
      >
        <thead class="volumes-stack-head">
          <tr>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.commits.hash') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.commits.subject') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.commits.repository') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.commits.session') }}
            </th>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ t('volumes.commits.time') }}
            </th>
          </tr>
        </thead>
        <tbody
          v-for="row in rows"
          :key="row.key"
          class="volumes-stack-body"
          :data-commit="row.commit.hash"
        >
          <tr class="volumes-stack-row">
            <th
              scope="row"
              class="chart-cell chart-name volumes-commit-code"
            >
              {{ row.hash }}
            </th>
            <td class="chart-cell volumes-commit-subject">
              {{ row.subject }}
              <span class="volumes-commit-action">
                <VButton
                  class="volumes-commit-attach"
                  size="inline"
                  variant="text"
                  :aria-expanded="row.open"
                  flush
                  @click="startAttach(row.key)"
                >
                  {{ t('volumes.commits.attach') }}
                </VButton>
              </span>
              <span
                v-if="row.failure && !row.open"
                class="volumes-commit-failure"
              >
                {{ failureSentence(row.failure) }}
              </span>
              <FailureAnswer
                v-if="!row.open"
                :failure="row.failure"
              />
            </td>
            <td class="chart-cell volumes-commit-words volumes-commit-repository">
              {{ row.repository }}
            </td>
            <td class="chart-cell volumes-commit-session">
              <SessionLink
                v-if="row.commit.session"
                :session="row.commit.session"
                :agent="row.commit.agent"
                :client="row.commit.client"
              />
            </td>
            <td class="chart-cell volumes-commit-plain">{{ row.time }}</td>
          </tr>
          <tr
            v-if="row.open"
            class="volumes-stack-row"
          >
            <td
              class="chart-cell volumes-commit-line"
              colspan="5"
            >
              <form
                class="volumes-attach"
                @submit.prevent="attach(row.commit)"
              >
                <SearchCombobox
                  class="volumes-attach-card"
                  :label="t('volumes.commits.card')"
                  :model-value="card?.value ?? ''"
                  :options="options"
                  :empty-label="cards.emptyLabel.value"
                  :waiting="cards.waiting.value"
                  :placeholder="t('volumes.commits.cardHint')"
                  :disabled="sending"
                  :error="failureSentence(row.failure)"
                  @search="cards.search"
                  @update:model-value="chooseCard(row.key, $event)"
                />
                <div class="volumes-attach-actions">
                  <VButton
                    type="submit"
                    variant="primary"
                    :disabled="!card || sending"
                  >
                    {{ sendWords }}
                  </VButton>
                  <VButton
                    variant="secondary"
                    :disabled="sending"
                    @click="stopAttach"
                  >
                    {{ t('volumes.commits.cancel') }}
                  </VButton>
                </div>
                <FailureAnswer
                  class="volumes-attach-answer"
                  :failure="row.failure"
                />
              </form>
            </td>
          </tr>
        </tbody>
      </ChartTable>
    </PlatformStatePanel>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
/* The dialog gives the list its whole height, which a short one leaves empty under it, and the
   ground its table's kept column is laid on. */
.volumes-commits {
  --color-chart-table-ground: var(--color-surface);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  container: volumes-commits / inline-size;
}

/* The subject over the row's action. The action stands on its own line at the column's start, its
   fill under the pointer reaching past the column's edge as an inline control's does. */
.volumes-commit-subject {
  min-inline-size: 14rem;
}

.volumes-commit-action {
  display: block;
  margin-block-start: var(--space-1);
}

.volumes-commit-failure {
  display: block;
  margin-block-start: var(--space-1);
  overflow-wrap: anywhere;
}

/* Where the columns do not fit (`stack`, the section's block in `volumesSection.css`), a commit is
   a block whose cells flow on lines: the hash and the subject, which takes what the hash leaves,
   with the action under it; the repository on a line of its own, breaking between its words; then
   the session and the time. The headings name nothing a block does not, so they are left to
   assistive technology. */
.volumes-commits[data-fit='stack'] {
  & .chart-cell.volumes-commit-subject {
    flex: 1 1 0;
    min-inline-size: min-content;
  }

  & :is(.volumes-commit-repository, .volumes-commit-line) {
    flex-basis: 100%;
  }
}

/* The repository's name wraps between its words, so a long one takes lines rather than the
   frame's width; the moment keeps to one line. */
.volumes-commit-words {
  min-inline-size: 8em;
}

.volumes-commit-session {
  min-inline-size: 11rem;
}

.volumes-commit-plain {
  white-space: nowrap;
}

.volumes-commit-code {
  font-family: var(--font-family-mono);
  white-space: nowrap;
}

/* The card's field and the two actions on one line where they fit, wrapping on a phone. The line
   stays at the frame's start and no wider than the section while a phone's table scrolls
   sideways under it, so the field never scrolls out of sight with the columns. */
.volumes-attach {
  position: sticky;
  inset-inline-start: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: end;
  max-inline-size: calc(100cqi - 2 * var(--space-3));
}

.volumes-attach-answer {
  flex: 1 0 100%;
}

.volumes-attach-card {
  flex: 1 1 18rem;
  min-width: 0;
}

.volumes-attach-actions {
  display: flex;
  gap: var(--space-2);
}
</style>
