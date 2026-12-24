<script setup lang="ts">
/**
 * The owner's names for the organizations agent work was billed to and their accounts: a row per
 * organization the past year's work or the quota saw, the most agent time first and with its share
 * of it, and under it a row per account of it, the most first; then any
 * organization or account already named that neither saw, so that name can still be taken away
 * (`seenAccountRows.ts`). Each row says which it is (`data-account-row`: `organization` or
 * `account`). A row says the name its profile or its weekly reset gives it, else what it is, an
 * account with when its week resets where that is known, and under that its whole id, its share,
 * and that two accounts' readings may run under it where they may.
 * Each row has a field for its name; the Analytics page and the quota alerts say the name wherever
 * they would have said an id (`accountLabel.ts`), with no hint of it.
 *
 * A local profile can label a known id. Only an explicit alias belongs in the editable field.
 * The field keeps what is typed until it is left or Enter is pressed, so a space between two words
 * can be typed. An emptied field takes the name away. Saving, a saved name and a cleared name each
 * say so on the group's status line. A failed save keeps the input, the reason and a retry on its
 * row.
 */
import { storeToRefs } from 'pinia'
import { computed, onMounted, reactive, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useSeenAccounts } from '@/pages/settings/composables/useSeenAccounts.ts'
import { seenAccountRows } from '@/pages/settings/utils/seenAccountRows.ts'
import type { AccountRow } from '@/pages/settings/utils/seenAccountRows.ts'

import { weeklyId } from '@/shared/api/accountIds.ts'
import { serviceRefusal } from '@/shared/api/serviceRefusal.ts'
import { failureMessageKey } from '@/shared/api/typedFailure.ts'
import { aliasOf, cleanAlias, MAX_ACCOUNT_ALIAS_LENGTH } from '@/shared/lib/accountAliases.ts'
import { accountLabel, idStart, ownAccountName, resetWords } from '@/shared/lib/accountLabel.ts'
import { enterCommits } from '@/shared/lib/enterCommits.ts'
import { failureSentence, saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { callFailure } from '@/shared/lib/refusalWords.ts'
import { overLimit } from '@/shared/lib/textLimit.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const { t, n, locale } = useI18n()
const namesStore = useAccountNamesStore()
const { names, labels, known, state: namesState } = storeToRefs(namesStore)
const { organizations, read, state, failures: readFailures } = useSeenAccounts()
const id = useId()

/** What the status line says of the name of a row's account or organization. */
type Said = (kind: 'cleared' | 'saved' | 'saveFailed' | 'saving', reason?: string) => string

/** Only unsent changes live in this tab. The store keeps writes and retries by account. */
const drafts = reactive(new Map<string, string>())
/** Capture the label too: a successful clear can remove the account from this list. */
const outcome = shallowRef<{ kind: 'saved' | 'cleared'; said: Said } | null>(null)
let latest = 0

const fieldId = (key: string) => `${id}-${key}`

function shareWords(share: number | null) {
  if (share === null) return t('settings.accountAliases.unseen')
  const said = n(share, share > 0 && share < 0.01 ? 'percentTenths' : 'percent')
  return t('settings.accountAliases.share', { share: said })
}

/** What Analytics calls an account with no name of the owner's (`accountLabel.ts`). */
const labelOf = (row: Extract<AccountRow, { kind: 'account' }>) =>
  accountLabel({ names: {}, profiles: labels.value }, row, {
    locale: locale.value,
    unplaced: (organization) => t('analytics.values.seat.unplaced', { organization }),
    weekly: (organization, reset) => t('analytics.values.seat.weekly', { organization, reset }),
  })

/** A row's words: what it is, its field's name, and what the status line calls it. */
function wordsOf(row: AccountRow) {
  const profile = aliasOf(labels.value, row.id)
  if (row.kind === 'organization') {
    const short = idStart(row.id)
    return {
      whole: row.id,
      underOrganization: false,
      profiled: profile !== null && aliasOf(names.value, row.id) === null,
      hints: [shareWords(row.share)],
      fieldLabel: t('settings.accountAliases.organization.field', { id: row.id }),
      label: profile ?? t('settings.accountAliases.organization.unnamed'),
      short,
      said: ((kind, reason = '') =>
        t(`settings.accountAliases.organization.${kind}`, { short, reason })) satisfies Said,
    }
  }
  const { weeklyReset } = row
  // The one name an account takes from elsewhere: its weekly reset's, given before its UUID was known.
  const inherited =
    row.uuid && weeklyReset ? aliasOf(names.value, weeklyId(row.organization, weeklyReset)) : null
  const reset = weeklyReset
    ? t('settings.accountAliases.weekly', {
        reset: resetWords(weeklyReset, locale.value, row.weekEndsAt),
      })
    : t('settings.accountAliases.unnamed')
  const hints = [shareWords(row.share)]
  if (row.shared) hints.push(t('settings.accountAliases.shared'))
  const short = labelOf(row)
  return {
    whole: row.uuid,
    underOrganization: true,
    profiled: profile !== null && ownAccountName(names.value, row.id, weeklyReset) === null,
    hints,
    fieldLabel: t('settings.accountAliases.field', { id: row.id }),
    label: inherited ?? profile ?? reset,
    short,
    said: ((kind, reason = '') =>
      t(`settings.accountAliases.${kind}`, { short, reason })) satisfies Said,
  }
}

// Keep unseen accounts in the list while a clear or a newer draft still owns the field.
const fields = computed(() => {
  if (!known.value || state.value !== 'ready') return []
  const keys = new Set([...Object.keys(names.value), ...drafts.keys(), ...namesStore.edited])
  return seenAccountRows(organizations.value, [...keys]).map((row) => {
    const words = wordsOf(row)
    const hints = words.profiled
      ? [t('settings.accountAliases.profile'), ...words.hints]
      : words.hints
    return { ...row, ...words, hint: hints.join(' · '), fieldId: fieldId(row.id) }
  })
})

const rows = computed(() =>
  fields.value.map((row) => {
    const alias = aliasOf(names.value, row.id)
    const attempt = namesStore.attempt(row.id)
    const draft = drafts.get(row.id) ?? attempt?.text
    const text = draft ?? alias ?? ''
    const failure =
      attempt?.kind === 'failed' && attempt.text === text
        ? saidWithin(callFailure(attempt.error, serviceRefusal(attempt.error), t), (reason) =>
            row.said('saveFailed', reason),
          )
        : ''
    return {
      ...row,
      attempt,
      failure,
      text,
    }
  }),
)

function type(key: string, value: string) {
  drafts.set(key, value)
}

/** Move a submitted draft to the store. A later edit is independent of that write. */
async function commit(key: string, retry = false) {
  const attempt = namesStore.attempt(key)
  const typed = drafts.get(key) ?? (retry && attempt?.kind === 'failed' ? attempt.text : undefined)
  // A longer name stays in its field, which says why, until it is shortened.
  if (typed === undefined || overLimit(typed.trim(), MAX_ACCOUNT_ALIAS_LENGTH)) return
  const row = rows.value.find((one) => one.id === key)
  const said = cleanAlias(typed)
  drafts.delete(key)
  const write = ++latest
  outcome.value = null
  if (namesStore.canCompare(key) && said === (aliasOf(names.value, key) ?? '')) {
    namesStore.forgetFailure(key)
    return
  }
  try {
    await namesStore.save(key, said, typed)
    if (write === latest && row)
      outcome.value = { said: row.said, kind: said ? 'saved' : 'cleared' }
  } catch {
    // The failed edit and its reason belong to this account in the store.
  }
}

function press(key: string, event: KeyboardEvent) {
  if (enterCommits(event)) void commit(key)
}

const retryable = computed(() => state.value === 'failed' || namesState.value === 'failed')

function retry() {
  if (state.value === 'failed') void read()
  if (namesState.value === 'failed') void namesStore.read()
}

const reading = computed(() => !retryable.value && (state.value === 'loading' || !known.value))
const { held: waitHeld, shown: waitShown } = useLoadingPresence(() => reading.value)
/** What the service itself answered to the reads that failed, with the status of each. */
const readAnswers = computed(() =>
  readFailures.value
    .map(({ answer, failure: { status } }) =>
      [status === null ? '' : `HTTP ${status}`, answer].filter(Boolean).join(': '),
    )
    .filter(Boolean)
    .join(' · '),
)
const status = computed((): FailureWords => {
  if (state.value === 'failed') {
    const details = readFailures.value.map(({ source, failure }) =>
      t(`settings.accountAliases.sources.${source}`, { reason: t(failureMessageKey(failure)) }),
    )
    if (namesState.value === 'failed') details.push(t('settings.accountAliases.namesFailed'))
    return {
      text: [t('settings.accountAliases.failed'), ...details].join(' '),
      answer: readAnswers.value,
    }
  }
  if (namesState.value === 'failed') return t('settings.accountAliases.namesFailed')
  if (reading.value) return ''
  const saving = rows.value.find((row) => row.attempt?.kind === 'saving')
  if (saving) return saving.said('saving')
  if (outcome.value) return outcome.value.said(outcome.value.kind)
  return rows.value.length ? '' : t('settings.accountAliases.none')
})

onMounted(() => void namesStore.read())
</script>

<template>
  <SettingsGroup :title="t('settings.accountAliases.title')">
    <div
      v-if="waitHeld"
      class="accounts-wait"
    >
      <WaitBlock
        form="fields"
        :shown="waitShown"
        announced
      />
    </div>
    <template v-else>
      <SettingsRow
        v-for="row in rows"
        :key="row.id"
        :set-in="row.underOrganization"
        :data-account-row="row.kind"
        :label="row.label"
        :hint="row.hint"
        :failure="row.failure"
      >
        <template #hint>
          <span
            v-if="row.whole"
            class="account-id"
            data-part="account-id"
            >{{ row.whole }}</span
          >
          {{ row.hint }}
        </template>
        <VTextInput
          autocomplete="off"
          size="compact"
          :detail="t('settings.accountAliases.kept')"
          :control-id="row.fieldId"
          :model-value="row.text"
          :label="row.fieldLabel"
          :maxlength="MAX_ACCOUNT_ALIAS_LENGTH"
          :placeholder="t('settings.accountAliases.placeholder')"
          hide-label
          @focusout="commit(row.id)"
          @keydown="press(row.id, $event)"
          @update:model-value="type(row.id, $event)"
        />
        <VButton
          v-if="row.failure"
          size="compact"
          :aria-label="t('settings.accountAliases.retryName', { short: row.short })"
          @click="commit(row.id, true)"
        >
          {{ t('platform.actions.retry') }}
        </VButton>
      </SettingsRow>
    </template>
    <div
      v-if="status"
      class="accounts-status"
    >
      <span role="status">{{ failureSentence(status) }}</span>
      <VButton
        v-if="retryable"
        size="compact"
        @click="retry"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
      <FailureAnswer
        class="accounts-answer"
        :failure="status"
      />
    </div>
  </SettingsGroup>
</template>

<style scoped>
.accounts-wait {
  padding: var(--space-4);
}

.account-id {
  display: block;
  font-family: var(--font-family-mono);
  overflow-wrap: anywhere;
}

.accounts-answer {
  flex: 1 1 100%;
  min-width: 0;
}

.accounts-status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  padding: var(--space-3) var(--space-4);
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
