import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import ChainBlockers from '@/widgets/work-item-inspector/components/ChainBlockers.vue'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { largeGoalChain } from '../fixtures/chain.ts'

it('keeps every open dependency of the first obstructed step, holds and outside sources separate', async () => {
  const base = largeGoalChain()
  const [a, b, c, closed] = base.members
  const step = { ...a, open: true, withheld: ['waits', 'question'] as const }
  const owner = {
    ...b,
    open: true,
    claim_ref: 'codex (session 12345678-0001-4999-9999-999999999999)',
    claim_state: 'live' as const,
  }
  const stale = {
    ...c,
    open: true,
    claim_ref: 'former-private-holder',
    claim_state: 'stale' as const,
  }
  const edge = (from: string, reference: string, terminal: boolean | null) => ({
    from,
    to: a.work_item_id,
    kind: 'blocks' as const,
    reference,
    is_terminal: terminal,
  })
  const chain: WorkItemChain = {
    ...base,
    members: [{ ...step, withheld: [...step.withheld] }, owner, stale, closed],
    edges: [
      edge(b.work_item_id, b.reference, false),
      edge(c.work_item_id, c.reference, false),
      { ...edge('outside', 'OUT-9', false), title: 'Review the account migration' },
      edge('former', 'OUT-10', true),
      edge('unknown', 'OUT-11', null),
      edge(b.work_item_id, b.reference, false),
    ],
  }
  const wrapper = mount(ChainBlockers, { props: { chain }, global: { plugins: [i18n] } })
  expect(wrapper.findAll('button').map((b) => b.text())).toEqual([
    a.reference,
    b.reference,
    c.reference,
    'OUT-9',
  ])
  expect(wrapper.text()).toContain('codex')
  expect(wrapper.text()).toContain(`${a.reference} · ${a.title}`)
  expect(wrapper.text()).toContain('Review the account migration')
  expect(wrapper.text()).not.toContain('former-private-holder')
  expect(wrapper.text()).toContain(i18n.global.t('workItem.withheld.question'))
  expect(wrapper.text()).toContain('53')
  await wrapper.findAll('button')[3].trigger('click')
  expect(wrapper.emitted('open')).toEqual([['OUT-9']])
  await wrapper.setProps({
    chain: { ...chain, members: [{ ...a, open: true }], edges: [edge('former', 'OUT-10', true)] },
  })
  expect(wrapper.find('button').exists()).toBe(false)
  wrapper.unmount()
})
