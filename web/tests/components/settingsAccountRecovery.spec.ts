import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import QuotaAccountCard from '@/pages/analytics/components/QuotaAccount.vue'

import VMenu from '@/shared/ui/VMenu.vue'

import { serveUsage } from '../fixtures/analytics.ts'
import { stubAccountNames } from '../support/accountNames.ts'
import { analyticsI18n, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { A, B, FORMER, quota, STRETCHES, TODAY } from '../support/seenAccounts.ts'
import { accountField, clearOf, mountAccounts, retryOf, valueOf } from './settingsAccountsHost.ts'

describe('account name recovery in Settings', () => {
  let names: ReturnType<typeof stubAccountNames>

  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'], now: TODAY })
    stubAnalyticsReads((query) => serveUsage(STRETCHES, query), quota)
    names = stubAccountNames()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function mountQuotaAccount() {
    const account = quota().quota.accounts.find((row) => row.account === B)
    if (!account) throw new Error('missing quota account')
    return mount(QuotaAccountCard, {
      props: {
        account,
        freshFor: 60,
        now: TODAY.getTime(),
        poll: { on: false, only: [] },
        section: 'quota_week',
        shown: 'chart',
        today: '2026-11-12',
      },
      global: { plugins: [analyticsI18n()] },
    })
  }

  it('keeps the profile on its own quota card until its alias is saved', async () => {
    names.profiles[A] = 'North'
    names.profiles[B] = 'South'
    const settings = await mountAccounts()
    const card = mountQuotaAccount()
    expect(card.text()).toContain('South')
    expect(card.text()).not.toContain('North')
    const field = accountField(settings, B)
    await field.setValue('Desk')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(card.text()).toContain('Desk')
    expect(card.text()).not.toContain('South')
  })

  it('retries a rejected Analytics rename on the same account in Settings', async () => {
    const card = mountQuotaAccount()
    const rename = card
      .getComponent(VMenu)
      .props('entries')
      .find((entry) => entry.key === 'rename')
    if (rename?.kind !== 'action') throw new Error('missing rename action')
    rename.select()
    await flushPromises()
    const field = card.get('[data-account-head="field"] input')
    names.refuse({ status: 400, message: 'Name refused' })
    await field.setValue('  Night   shift ')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(card.text()).toContain('Name refused')
    card.unmount()

    const settings = await mountAccounts()
    expect(valueOf(accountField(settings, B))).toBe('  Night   shift ')
    expect(settings.get('[role="alert"]').text()).toContain('Name refused')
    expect(names.stored).toEqual({})
    await retryOf(settings).trigger('click')
    await flushPromises()
    expect(names.stored).toEqual({ [B]: 'Night shift' })
    expect(valueOf(accountField(settings, B))).toBe('Night shift')
    expect(settings.find('[role="alert"]').exists()).toBe(false)
  })

  it.each(['remount', 'another save'])(
    'keeps a failed name and its retry after %s',
    async (step) => {
      let wrapper = await mountAccounts()
      names.hold()
      await accountField(wrapper, A).setValue('Desk')
      await accountField(wrapper, A).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      if (step === 'remount') {
        wrapper.unmount()
        wrapper = await mountAccounts()
      } else {
        await accountField(wrapper, B).setValue('Travel')
        await accountField(wrapper, B).trigger('focusout')
      }
      names.refuse({ status: 400, message: 'Name refused' })
      names.release()
      await flushPromises()
      expect(valueOf(accountField(wrapper, A))).toBe('Desk')
      expect(wrapper.get('[role="alert"]').text()).toContain('Name refused')
      await retryOf(wrapper).trigger('click')
      await flushPromises()
      expect(names.stored).toEqual(
        step === 'remount' ? { [A]: 'Desk' } : { [A]: 'Desk', [B]: 'Travel' },
      )
    },
  )

  it('keeps an unseen account while a new name replaces one being cleared', async () => {
    names.stored[FORMER] = 'Desk'
    const wrapper = await mountAccounts()
    names.hold()
    await clearOf(wrapper, FORMER).trigger('click')
    await accountField(wrapper, FORMER).setValue('New')
    names.release()
    await flushPromises()
    expect(valueOf(accountField(wrapper, FORMER))).toBe('New')
    await accountField(wrapper, FORMER).trigger('focusout')
    await flushPromises()
    expect(names.stored).toEqual({ [FORMER]: 'New' })
  })

  it.each(['offline', 'server', 'unread'] as const)(
    'checks a lost write once and sends the next clear (%s)',
    async (loss) => {
      const wrapper = await mountAccounts()
      const reads = names.reads()
      names.loseReply(loss)
      const input = accountField(wrapper, A)
      await input.setValue('Desk')
      await input.trigger('focusout')
      await flushPromises()
      expect(names.stored).toEqual({ [A]: 'Desk' })
      expect(names.reads()).toBe(reads + 1)
      expect(wrapper.text().includes('Retry')).toBe(loss === 'unread')
      await clearOf(wrapper, A).trigger('click')
      await flushPromises()
      expect(names.writes.map((write) => write.names)).toEqual([{ [A]: 'Desk' }, { [A]: '' }])
      expect(names.stored).toEqual({})
      expect(valueOf(input)).toBe('')
    },
  )

  it('recognises a previously unconfirmed save on the next read without replaying it', async () => {
    const wrapper = await mountAccounts()
    names.loseReply('unread')
    await accountField(wrapper, A).setValue('Desk')
    await accountField(wrapper, A).trigger('focusout')
    await flushPromises()
    expect(retryOf(wrapper).exists()).toBe(true)
    wrapper.unmount()
    const again = await mountAccounts()
    expect(valueOf(accountField(again, A))).toBe('Desk')
    expect(again.text()).not.toContain('Retry')
    expect(names.writes).toEqual([{ names: { [A]: 'Desk' }, replace: true }])
  })

  it('drops the failed status when the owner returns to the kept name', async () => {
    const wrapper = await mountAccounts()
    names.refuse({ status: 400, message: 'refused' })
    await accountField(wrapper, A).setValue('Desk')
    await accountField(wrapper, A).trigger('focusout')
    await flushPromises()
    expect(retryOf(wrapper).exists()).toBe(true)
    await clearOf(wrapper, A).trigger('click')
    await flushPromises()
    expect(names.reads()).toBe(1)
    expect(names.writes).toEqual([])
    expect(wrapper.text()).not.toContain('Retry')
    expect(valueOf(accountField(wrapper, A))).toBe('')
    expect(names.stored).toEqual({})
  })

  it('keeps the third draft when its text matches the first save, even on failure', async () => {
    const wrapper = await mountAccounts()
    names.hold()
    const input = accountField(wrapper, A)
    for (const name of ['Desk', 'Travel', 'Desk']) {
      await input.setValue(name)
      await input.trigger('focusout')
    }
    await flushPromises()
    names.releaseOne()
    await flushPromises()
    names.releaseOne()
    await flushPromises()
    expect(names.stored).toEqual({ [A]: 'Travel' })
    names.refuse({ status: 400, message: 'refused' })
    names.release()
    await flushPromises()
    expect(valueOf(input)).toBe('Desk')
    expect(wrapper.get('[role="alert"]').text()).toContain('refused')
    await retryOf(wrapper).trigger('click')
    await flushPromises()
    expect(names.stored).toEqual({ [A]: 'Desk' })
  })
})
