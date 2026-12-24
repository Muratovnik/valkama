<script setup lang="ts">
/**
 * The owner's names for the organizations agent work was billed to and their accounts: a row per
 * organization the past year's work or the quota saw, the most agent time first and with its share
 * of it, and under it a row per account of it, the most first; then any
 * organization or account already named that neither saw, so that name can still be taken away
 * (`seenAccountRows.ts`). Each row says which it is (`data-account-row`: `organization` or
 * `account`). An organization's row is its whole id; an account's is its UUID, or when
 * its week resets for one known by its weekly reset alone, with that two accounts' readings may run
 * under it where they may. Each row has a field for its name and a way to clear it; the field's
 * placeholder says what Analytics shows without one (`accountLabel.ts`), and the Analytics page and
 * the quota alerts say the name wherever they would have said that, with no hint of the id.
 *
 * A local profile can label a known id. Only an explicit alias belongs in the editable field.
 * The field keeps what is typed until it is left or Enter is pressed, so a space between two words
 * can be typed. Saving, a saved name and a cleared name each say so on the group's status line.
 * A failed save keeps the input, the reason and a retry on its row. Clearing leaves the field
 * in focus, as a colour's reset does.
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
import { accountNamesFailure } from '@/shared/api/quotaApi.ts'
import { failureMessage } from '@/shared/api/typedFailure.ts'
import { aliasOf, cleanAlias, MAX_ACCOUNT_ALIAS_LENGTH } from '@/shared/lib/accountAliases.ts'
import type { AccountAliases } from '@/shared/lib/accountAliases.ts'
import { accountLabel, idStart, ownAccountName, resetWords } from '@/shared/lib/accountLabel.ts'
import { enterCommits } from '@/shared/lib/enterCommits.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { overLimit } from '@/shared/lib/textLimit.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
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

/** What Analytics calls an account by the names given (`accountLabel.ts`). */
const labelOf = (row: Extract<AccountRow, { kind: 'account' }>, given: AccountAliases) =>
  accountLabel({ names: given, profiles: labels.value }, row, {
    locale: locale.value,
    unplaced: (organization) => t('analytics.values.seat.unplaced', { organization }),
    weekly: (organization, reset) => t('analytics.values.seat.weekly', { organization, reset }),
  })

/** A row's words: what it is, its fields' names, and what the status line calls it. */
function wordsOf(row: AccountRow) {
  if (row.kind === 'organization') {
    const short = idStart(row.id)
    return {
      label: row.id,
      isId: true,
      underOrganization: false,
      hint: shareWords(row.share),
      fieldLabel: t('settings.accountAliases.organization.field', { id: row.id }),
      clearLabel: t('settings.accountAliases.organization.clearName', { id: row.id }),
      shown: aliasOf(labels.value, row.id) ?? short,
      short,
      said: ((kind, reason = '') =>
        t(`settings.accountAliases.organization.${kind}`, { short, reason })) satisfies Said,
    }
  }
  // The only names an account can inherit are its organization's and its weekly reset's.
  const organization = aliasOf(names.value, row.organization)
  const others: Record<string, string> = organization ? { [row.organization]: organization } : {}
  if (row.uuid && row.weeklyReset) {
    const weekly = weeklyId(row.organization, row.weeklyReset)
    const inherited = aliasOf(names.value, weekly)
    if (inherited) others[weekly] = inherited
  }
  const hint = shareWords(row.share)
  const short = labelOf(row, {})
  return {
    label:
      row.uuid ??
      t('settings.accountAliases.weekly', {
        reset: resetWords(row.weeklyReset ?? '', locale.value, row.weekEndsAt),
      }),
    isId: row.uuid !== null,
    underOrganization: true,
    hint: row.shared ? `${hint} · ${t('settings.accountAliases.shared')}` : hint,
    fieldLabel: t('settings.accountAliases.field', { id: row.id }),
    clearLabel: t('settings.accountAliases.clearName', { id: row.id }),
    // What Analytics says while the field is empty: the rule without the account's own name.
    shown: labelOf(row, others),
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
    const weeklyReset = row.kind === 'account' ? row.weeklyReset : null
    const profile = ownAccountName(names.value, row.id, weeklyReset)
      ? null
      : aliasOf(labels.value, row.id)
    return {
      ...row,
      ...words,
      profile,
      fieldId: fieldId(row.id),
      placeholder: profile
        ? t('settings.accountAliases.overrideProfile', { name: profile })
        : t('settings.accountAliases.placeholder', { short: words.shown }),
    }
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
        ? row.said('saveFailed', accountNamesFailure(attempt.error, t))
        : ''
    return {
      ...row,
      attempt,
      failure,
      clearable: alias !== null || Boolean(draft),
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

function clear(key: string) {
  type(key, '')
  void commit(key)
  placeFocus(document.querySelector<HTMLElement>(`#${CSS.escape(fieldId(key))}`))
}

const retryable = computed(() => state.value === 'failed' || namesState.value === 'failed')

function retry() {
  if (state.value === 'failed') void read()
  if (namesState.value === 'failed') void namesStore.read()
}

const reading = computed(() => !retryable.value && (state.value === 'loading' || !known.value))
const { held: waitHeld, shown: waitShown } = useLoadingPresence(() => reading.value)
const status = computed(() => {
  if (state.value === 'failed') {
    const details = readFailures.value.map(({ source, failure, detail }) => {
      const message = failureMessage(failure)
      const reason = detail ?? t(message.key, message.params ?? {})
      const diagnosis = failure.status === null ? reason : `HTTP ${failure.status}: ${reason}`
      return t(`settings.accountAliases.sources.${source}`, { reason: diagnosis })
    })
    if (namesState.value === 'failed') details.push(t('settings.accountAliases.namesFailed'))
    return [t('settings.accountAliases.failed'), ...details].join(' ')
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
        <template #label>
          <span
            v-if="row.profile"
            class="account-profile"
            >{{ t('settings.accountAliases.profile', { name: row.profile }) }}</span
          >
          <span :class="{ 'account-id': row.isId }">{{ row.label }}</span>
        </template>
        <div class="account-field">
          <VTextInput
            class="account-input"
            autocomplete="off"
            size="compact"
            :detail="t('settings.accountAliases.kept')"
            :control-id="row.fieldId"
            :model-value="row.text"
            :label="row.fieldLabel"
            :maxlength="MAX_ACCOUNT_ALIAS_LENGTH"
            :placeholder="row.placeholder"
            hide-label
            @focusout="commit(row.id)"
            @keydown="press(row.id, $event)"
            @update:model-value="type(row.id, $event)"
          />
          <VButton
            variant="ghost"
            size="compact"
            :disabled="!row.clearable"
            :aria-label="row.clearLabel"
            @click="clear(row.id)"
          >
            {{ t('settings.accountAliases.clear') }}
          </VButton>
        </div>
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
      <span role="status">{{ status }}</span>
      <VButton
        v-if="retryable"
        size="compact"
        @click="retry"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </div>
  </SettingsGroup>
</template>

<style scoped>
.accounts-wait {
  padding: var(--space-4);
}

.account-profile {
  display: block;
  overflow-wrap: anywhere;
}

.account-id {
  font-family: var(--font-family-mono);
  overflow-wrap: anywhere;
}

.account-field {
  display: flex;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  min-width: 0;
}

.account-input {
  flex: 1;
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
