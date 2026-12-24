/**
 * The menu at a quota account's name (`useAccountActions`). The oracle is the requirement: three
 * entries in order — rename, add to filter, copy the whole id — for every account. The
 * filter's entry is absent where there is no page filter and disabled, «Already in filter», where
 * the filter by account (`seat`) holds the account; a rename saves through the names Valkama keeps
 * by the account's id, or by its organization's on the card of an organization no source read,
 * cleaned as Settings cleans one, on Enter, leaves the name on Escape, and gives the focus back to
 * the menu either way; a save that fails keeps the field and says why; a copy puts the account's
 * UUID, or its organization's id where it has none, on the clipboard and says so.
 */
import { defineComponent, h, nextTick } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import QuotaAccountCard from '@/pages/analytics/components/QuotaAccount.vue'
import { useAccountActions } from '@/pages/analytics/composables/useAccountActions.ts'
import { providePageFilter } from '@/pages/analytics/composables/usePageFilter.ts'

import { DEFAULT_VIEW } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { QuotaAccount, UsageFilters } from '@/shared/api/analyticsApi.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VMenu from '@/shared/ui/VMenu.vue'

import { stubAccountNames } from '../support/accountNames.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'
import { clipboard } from '../support/documentLinks.ts'

const ORGANIZATION = '5b0c7e21-4a3f-4d8e-9c16-2f7a8b9d0e1f'
const UUID = '0b7d4e19-1c2d-4e3f-8a4b-5c6d7e8f9a0b'
const ID = `${ORGANIZATION}/${UUID}`
const WEEKLY = `${ORGANIZATION}/weekly:4T09:00Z`
const ACCOUNT: QuotaAccount = {
  account: ID,
  organization: ORGANIZATION,
  account_uuid: UUID,
  weekly_reset: '4T09:00Z',
  shared: false,
  name: null,
  organization_name: null,
  plan: null,
  no_source: false,
  unread_time_share: null,
  windows: [],
}
/** The card of an organization that worked and that no source read. */
const UNREAD: QuotaAccount = {
  ...ACCOUNT,
  account: `${ORGANIZATION}/`,
  account_uuid: null,
  weekly_reset: null,
  no_source: true,
  unread_time_share: 0.99,
}

const drawNothing = () => h('div')
const press = (key: string) => new KeyboardEvent('keydown', { key, cancelable: true })

type Actions = ReturnType<typeof useAccountActions>

/** The account's actions, on a page whose filter holds `filters`, or on no page at all. */
function actionsOf(account: QuotaAccount, filters: UsageFilters | null = {}) {
  const added: unknown[] = []
  const focused: string[] = []
  const renamed: string[] = []
  const refused: unknown[] = []
  let actions: Actions | null = null
  const view: AnalyticsView = { ...DEFAULT_VIEW, by: 'quota_week', filters: filters ?? {} }
  // The menu reads the filter its page provides, so the page is the account's parent.
  const menu = {
    setup() {
      actions = useAccountActions({
        account: () => account,
        fieldId: 'name-field',
        focusMenu: () => focused.push('menu'),
        renamed: () => renamed.push('renamed'),
      })
      return drawNothing
    },
  }
  const drawMenu = () => h(menu)
  mount(
    defineComponent({
      setup() {
        if (filters)
          providePageFilter({
            change: (next) => {
              added.push(next.filters)
              return true
            },
            full: (dimension) => refused.push(dimension),
            view: () => view,
          })
        return drawMenu
      },
    }),
    { global: { plugins: [analyticsI18n()] } },
  )
  if (!actions) throw new Error('the account gave no actions')
  return { actions: actions as Actions, added, focused, renamed }
}

const menuAction = (entries: readonly MenuEntry[], key: string) => {
  const found = entries.find((one) => one.key === key)
  if (found?.kind !== 'action') throw new Error(`no action ${key}`)
  return found
}

const entry = (actions: Actions, key: string) => menuAction(actions.entries.value, key)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the menu at a quota account’s name', () => {
  it('offers rename, add to filter and copy, and no filter’s entry outside the page', () => {
    useAccountNamesStore().names = { [ID]: 'Work' }
    const onPage = actionsOf(ACCOUNT).actions
    expect(
      onPage.entries.value.map((one) => [one.key, one.kind === 'action' && one.label]),
    ).toEqual([
      ['rename', 'Rename'],
      ['filter', 'Add to filter'],
      ['copy', 'Copy ID'],
    ])
    expect(actionsOf(ACCOUNT, null).actions.entries.value.map((one) => one.key)).toEqual([
      'rename',
      'copy',
    ])
  })

  it('keeps one edit action as an unnamed account acquires a name', () => {
    const store = useAccountNamesStore()
    const actions = actionsOf(ACCOUNT).actions
    expect(entry(actions, 'rename').icon).toBe('edit')
    expect(actions.entries.value.map((one) => one.key)).toEqual(['rename', 'filter', 'copy'])
    store.names = { [ID]: 'Work' }
    expect(actions.entries.value.map((one) => one.key)).toEqual(['rename', 'filter', 'copy'])
  })

  it('adds the account beside the accounts the filter holds, and is disabled once it holds it', () => {
    const { actions, added } = actionsOf(ACCOUNT, { seat: ['org-other/acct-other'] })
    entry(actions, 'filter').select()
    expect(added).toEqual([{ seat: [ID, 'org-other/acct-other'] }])

    const held = entry(actionsOf(ACCOUNT, { seat: [ID] }).actions, 'filter')
    expect([held.label, held.disabled]).toEqual(['Already in filter', true])
    // Its organization in the filter by organization is not the account.
    const organization = entry(actionsOf(ACCOUNT, { account: [ORGANIZATION] }).actions, 'filter')
    expect([organization.label, organization.disabled]).toEqual(['Add to filter', false])
  })

  it('saves a cleaned name on Enter by the account and gives the focus back', async () => {
    const store = useAccountNamesStore()
    const save = vi.spyOn(store, 'save').mockResolvedValue()
    const { actions, focused, renamed } = actionsOf(ACCOUNT)
    await actions.rename()
    expect(actions.draft.value).toBe('')
    actions.type('  Night   shift ')
    actions.press(press('Enter'))
    await flushPromises()
    expect(save).toHaveBeenCalledWith(ID, 'Night shift', '  Night   shift ')
    expect([actions.draft.value, focused, renamed]).toEqual([null, ['menu'], ['renamed']])
  })

  it.each(['en', 'ru'] as const)(
    'leaves a newer, unsubmitted name editable in %s',
    async (locale) => {
      const server = stubAccountNames()
      server.hold()
      const card = mount(QuotaAccountCard, {
        props: {
          account: ACCOUNT,
          freshFor: 60,
          now: Date.UTC(2025, 0, 1),
          poll: { on: false, only: [] },
          section: 'quota_week',
          shown: 'chart',
          today: '2025-01-01',
        },
        global: { plugins: [analyticsI18n(locale)] },
      })
      menuAction(card.getComponent(VMenu).props('entries'), 'rename').select()
      await nextTick()
      const field = () => card.get<HTMLInputElement>('[data-account-head="field"] input')
      await field().setValue('Day')
      await field().trigger('keydown', { key: 'Enter' })
      await flushPromises()
      await field().setValue('Day shift')
      server.release()
      await flushPromises()
      expect(server.stored[ID]).toBe('Day')
      expect(server.writes).toHaveLength(1)
      expect(field().element.value).toBe('Day shift')

      await field().trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(server.stored[ID]).toBe('Day shift')
      expect(card.find('[data-account-head="field"]').exists()).toBe(false)
    },
  )

  it.each(['Enter', 'Escape'])('leaves %s to the input method while composing', async (key) => {
    const server = stubAccountNames()
    const { actions, focused } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('Partial')
    const event = new KeyboardEvent('keydown', { key, isComposing: true, cancelable: true })
    actions.press(event)
    await flushPromises()
    expect(event.defaultPrevented).toBe(false)
    expect(actions.draft.value).toBe('Partial')
    expect(focused).toEqual([])
    expect(server.writes).toEqual([])
    actions.type('Whole')
    actions.press(press('Enter'))
    await flushPromises()
    expect(server.stored).toEqual({ [ID]: 'Whole' })
  })

  it.each([
    { account: { ...ACCOUNT, name: 'Old' }, id: ID },
    { account: { ...UNREAD, organization_name: 'Old' }, id: ORGANIZATION },
  ])('prefers a confirmed clear over the quota’s older name for $id', async ({ account, id }) => {
    const server = stubAccountNames({ [id]: 'Old' })
    const { actions } = actionsOf(account)
    await actions.rename()
    expect(actions.draft.value).toBe('Old')
    actions.type('')
    await actions.save()
    expect(server.stored).toEqual({})
    expect(entry(actions, 'rename').icon).toBe('edit')
    await actions.rename()
    expect(actions.draft.value).toBe('')
    actions.type('Old')
    await actions.save()
    expect(server.stored).toEqual({ [id]: 'Old' })
  })

  it.each(['Second name', ''])(
    'queues %j without closing the editor on the first answer',
    async (second) => {
      const server = stubAccountNames()
      server.hold()
      const { actions, focused } = actionsOf(ACCOUNT)
      await actions.rename()
      actions.type('First')
      actions.press(press('Enter'))
      await flushPromises()
      actions.type(second)
      actions.press(press('Enter'))
      void actions.save()
      server.releaseOne()
      await flushPromises()
      expect(server.stored[ID]).toBe('First')
      expect(actions.draft.value).toBe(second)
      expect(focused).toEqual([])
      server.release()
      await flushPromises()
      expect(server.writes.map(({ names }) => names[ID])).toEqual(['First', second])
      expect(server.stored).toEqual(second ? { [ID]: second } : {})
      expect(actions.draft.value).toBeNull()
      expect(focused).toEqual(['menu'])
    },
  )

  it('does not close a renamed field or show an old failure over a new edit', async () => {
    const server = stubAccountNames()
    server.hold()
    server.refuse({ status: 400, message: 'First refused' })
    const { actions, focused } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('First')
    actions.press(press('Enter'))
    await flushPromises()
    actions.type('Second')
    server.release()
    await flushPromises()
    expect([actions.draft.value, actions.failure.value, focused]).toEqual(['Second', '', []])
    await actions.save()
    expect(server.stored[ID]).toBe('Second')
    expect(focused).toEqual(['menu'])
  })

  it.each(['offline', 'unread'] as const)(
    'clears a name even if its first reply was lost (%s)',
    async (loss) => {
      const server = stubAccountNames()
      server.loseReply(loss)
      const { actions } = actionsOf(ACCOUNT)
      await actions.rename()
      actions.type('Desk')
      await actions.save()
      expect(server.stored).toEqual({ [ID]: 'Desk' })
      expect(server.reads()).toBe(1)
      if (loss === 'offline') await actions.rename()
      actions.type('')
      await actions.save()
      expect(server.stored).toEqual({})
      expect(server.writes.map((write) => write.names[ID])).toEqual(['Desk', ''])
    },
  )

  it('never sends a stale name on blur after discarding an unconfirmed edit', async () => {
    const server = stubAccountNames()
    server.loseReply('unread')
    const { actions } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('Desk')
    await actions.save()
    expect(actions.failure.value).toMatch(/^Name not saved: /u)
    actions.press(press('Escape'))
    await actions.rename()
    await actions.save()
    expect(server.writes.map(({ names }) => names[ID])).toEqual(['Desk'])
    expect(server.stored).toEqual({ [ID]: 'Desk' })
  })

  it('clears a failed edit’s message once a later read confirms the name', async () => {
    const server = stubAccountNames()
    server.loseReply('unread')
    const { actions } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('Desk')
    await actions.save()
    expect(actions.failure.value).toMatch(/^Name not saved: /u)
    await useAccountNamesStore().read()
    expect(actions.failure.value).toBe('')
    expect(actions.draft.value).toBe('Desk')
    await actions.save()
    expect(server.writes.map(({ names }) => names[ID])).toEqual(['Desk'])
  })

  it('discards a refused draft on Escape so a later blur cannot save it', async () => {
    const server = stubAccountNames({ [ID]: 'Original' })
    const store = useAccountNamesStore()
    await store.read()
    server.refuse({ status: 400, message: 'Rejected' })
    const { actions } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('Discard me')
    await actions.save()
    expect(actions.failure.value).toBe('Name not saved: The service refused this action')
    actions.press(press('Escape'))
    await actions.rename()
    expect(actions.draft.value).toBe('Original')
    expect(actions.failure.value).toBe('')
    await actions.save()
    expect(server.writes).toEqual([])
    expect(server.stored).toEqual({ [ID]: 'Original' })
    expect(server.reads()).toBe(1)
  })

  it('restores a failed edit in a reopened quota menu and retries it', async () => {
    const server = stubAccountNames()
    server.refuse({ status: 400, message: 'Refused name' })
    const first = actionsOf(ACCOUNT).actions
    await first.rename()
    first.type('  Desk  ')
    await first.save()
    const again = actionsOf(ACCOUNT).actions
    await again.rename()
    expect(again.draft.value).toBe('  Desk  ')
    expect(again.failure.value).toBe('Name not saved: The service refused this action')
    await again.save()
    expect(again.draft.value).toBeNull()
    expect(server.stored).toEqual({ [ID]: 'Desk' })
  })

  it('renames the organization on the card of one no source read', async () => {
    const store = useAccountNamesStore()
    store.names = { [ORGANIZATION]: 'Lab' }
    const save = vi.spyOn(store, 'save').mockResolvedValue()
    const { actions } = actionsOf(UNREAD)
    entry(actions, 'rename').select()
    expect(actions.draft.value).toBe('Lab')
    actions.type('Lab two')
    await actions.save()
    expect(save).toHaveBeenCalledWith(ORGANIZATION, 'Lab two', 'Lab two')
  })

  it('starts from the name the account’s weekly reset was given, until it has its own', () => {
    const store = useAccountNamesStore()
    store.names = { [ORGANIZATION]: 'Lab', [WEEKLY]: 'Desk' }
    const { actions } = actionsOf(ACCOUNT)
    entry(actions, 'rename').select()
    expect(actions.draft.value).toBe('Desk')
    store.names = { [WEEKLY]: 'Desk', [ID]: 'Own' }
    const own = actionsOf(ACCOUNT).actions
    entry(own, 'rename').select()
    expect(own.draft.value).toBe('Own')
  })

  it('leaves the name on Escape, and saves nothing for a name unchanged', async () => {
    const store = useAccountNamesStore()
    store.names = { [ID]: 'Work' }
    const save = vi.spyOn(store, 'save').mockResolvedValue()
    const { actions, focused } = actionsOf(ACCOUNT)
    entry(actions, 'rename').select()
    expect(actions.draft.value).toBe('Work')
    actions.type('Elsewhere')
    actions.press(press('Escape'))
    expect([actions.draft.value, focused]).toEqual([null, ['menu']])

    entry(actions, 'rename').select()
    actions.type(' Work ')
    await actions.save()
    expect(save).not.toHaveBeenCalled()
    expect(actions.draft.value).toBeNull()
  })

  it('keeps the field and says why where the save fails', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')))
    const { actions, focused, renamed } = actionsOf(ACCOUNT)
    await actions.rename()
    actions.type('Night shift')
    await actions.save()
    expect(actions.draft.value).toBe('Night shift')
    expect(actions.failure.value).toMatch(/^Name not saved: /u)
    expect([focused, renamed]).toEqual([[], []])
  })

  it('copies the account’s UUID, or its organization’s id where it has none, and says so', async () => {
    const writeText = clipboard()
    const { actions } = actionsOf(ACCOUNT)
    entry(actions, 'copy').select()
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(UUID)
    expect([actions.note.value, actions.noteFailed.value]).toEqual(['ID copied', false])

    const unseated = actionsOf({ ...ACCOUNT, account: WEEKLY, account_uuid: null }).actions
    entry(unseated, 'copy').select()
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(ORGANIZATION)

    clipboard(() => Promise.reject(new Error('denied')))
    const refused = actionsOf(ACCOUNT).actions
    entry(refused, 'copy').select()
    await flushPromises()
    expect([refused.note.value, refused.noteFailed.value]).toEqual(['ID not copied', true])
  })
})
