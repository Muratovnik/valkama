/**
 * What the menu at an account's name in the quota panel does (`QuotaAccount`), at most three
 * things, in this order:
 *
 * - «Rename», on an account with a name of its own, opens a field for its name in the account's heading, which saves through the names
 *   Valkama keeps and as Settings saves one (`accountNamesStore`, `cleanAlias`): Enter or leaving
 *   the field saves, Escape leaves the name as it was, and either gives the focus back to the menu's
 *   button. A save that fails keeps the field open and says why under it. A name is kept by the
 *   account's id (`accountIds.ts`); a card of an organization no source read names the
 *   organization.
 * - «Add to filter» adds the account to the page's filter by account (`seat`) beside the accounts
 *   there, through the page's one operation (`usePageFilter`); an account the filter holds offers
 *   it disabled, «Already in filter», and outside the page, where there is no filter, it is absent.
 * - «Copy ID» puts the account's whole id on the clipboard — its UUID, or its organization's id
 *   where no UUID is known — and says it was copied, or refused, for a few seconds (`useCopyNote`).
 *   That is where the whole id is reached: no hint says it.
 *
 * An account with no name of its own (`unnamed`) is offered that field by «Name» at its heading
 * (`rename`) and by nothing in the menu: one naming action for each state, so the menu never
 * repeats the button beside it.
 */
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { usePageFilter } from '@/pages/analytics/composables/usePageFilter.ts'

import type { QuotaAccount } from '@/shared/api/analyticsApi.ts'
import { accountNamesFailure } from '@/shared/api/quotaApi.ts'
import { aliasOf, cleanAlias } from '@/shared/lib/accountAliases.ts'
import { ownAccountName } from '@/shared/lib/accountLabel.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

export function useAccountActions(options: {
  /** The id of the name's field, which takes the focus when it opens. */
  fieldId: string
  account: () => QuotaAccount
  /** Gives the focus back to the menu's button. */
  focusMenu: () => void
  /** The name was saved: the quota's own answer still says the one before. */
  renamed: () => void
}) {
  const { t } = useI18n()
  const namesStore = useAccountNamesStore()
  const { names } = storeToRefs(namesStore)
  const pageFilter = usePageFilter()
  const copyNote = useCopyNote()

  const organization = () => options.account().organization
  /** Where the account's name is kept: its id, or its organization's for one no source read. */
  const key = () => (options.account().no_source ? organization() : options.account().account)
  /**
   * The name the account has now: Valkama's for it, for an account known by its UUID the one its
   * weekly reset was given, or the quota answer's until the names are read.
   */
  function kept() {
    const account = options.account()
    const held = account.no_source
      ? aliasOf(names.value, organization())
      : ownAccountName(names.value, account.account, account.weekly_reset)
    const previous = account.no_source ? account.organization_name : account.name
    return held ?? (namesStore.known ? '' : (previous ?? ''))
  }

  /** What the name's field holds while it is open; null while the name stands. */
  const draft = ref<string | null>(null)
  /** Why the last save failed, in words; empty otherwise. */
  const failure = computed(() => {
    const active = namesStore.attempt(key())
    if (active?.kind === 'failed' && draft.value === active.text)
      return t('analytics.quota.actions.renameFailed', {
        reason: accountNamesFailure(active.error, t),
      })
    return ''
  })
  // Enter and focusout can name the same edit, and typing can continue while it saves.
  let edit = 0
  let openedAt = 0
  let saving: number | null = null

  function type(value: string | number) {
    edit += 1
    draft.value = String(value)
  }

  async function rename() {
    const attempt = namesStore.attempt(key())
    type(attempt?.text ?? kept())
    // An untouched field must never write an older name back on blur after
    // a lost reply. A restored draft, however, can still be retried as is.
    if (!attempt) openedAt = edit
    await nextTick()
    placeFocus(document.querySelector<HTMLElement>(`#${CSS.escape(options.fieldId)}`))
  }

  function close() {
    edit += 1
    draft.value = null
    options.focusMenu()
  }

  /** Saves what the field holds where it differs from the name kept; Enter and leaving it. */
  async function save() {
    const typed = draft.value
    if (typed === null || saving === edit) return
    if (edit === openedAt) {
      close()
      return
    }
    const owner = key()
    const said = cleanAlias(typed)
    if (namesStore.canCompare(owner) && said === kept()) {
      namesStore.forgetFailure(owner)
      close()
      return
    }
    const current = edit
    saving = current
    try {
      await namesStore.save(owner, said, typed)
    } catch {
      // The store keeps the failed edit until a retry, an explicit Escape
      // or a later read confirming it. The field follows that one result.
      return
    } finally {
      if (saving === current) saving = null
    }
    if (current === edit && owner === key()) close()
    options.renamed()
  }

  /** Enter saves, Escape leaves the name as it was. */
  function press(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      namesStore.forgetFailure(key())
      close()
    }
  }

  /** The account's whole id: its UUID, or its organization's where no UUID is known. */
  const id = () => options.account().account_uuid ?? organization()
  const copy = () =>
    copyNote.copy(
      id(),
      t('analytics.quota.actions.copied'),
      t('analytics.quota.actions.copyFailed'),
    )

  /** Whether the account has no name of its own yet, which «Name» at its heading offers to give it. */
  const unnamed = computed(() => kept() === '')

  const entries = computed<MenuEntry[]>(() => {
    const held = pageFilter?.has('seat', options.account().account) ?? false
    return [
      ...(unnamed.value
        ? []
        : [
            {
              kind: 'action' as const,
              key: 'rename',
              label: t('analytics.quota.actions.rename'),
              icon: 'edit' as const,
              opens: true,
              select: () => void rename(),
            },
          ]),
      ...(pageFilter
        ? [
            {
              kind: 'action' as const,
              key: 'filter',
              label: held ? t('analytics.filters.held') : t('analytics.filters.add'),
              icon: 'filters',
              disabled: held,
              select: () => void pageFilter.add('seat', options.account().account),
            },
          ]
        : []),
      {
        kind: 'action',
        key: 'copy',
        label: t('analytics.quota.actions.copy'),
        icon: 'copy',
        select: () => void copy(),
      },
    ]
  })

  return {
    draft,
    entries,
    failure,
    note: copyNote.note,
    noteFailed: copyNote.failed,
    press,
    rename,
    save,
    type,
    unnamed,
  }
}
