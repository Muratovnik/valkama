/**
 * Work put off until a condition Valkama checks over the network: what the «i» after
 * its state says, and «Stop waiting», which leaves the work put off until its day. The card is the server's
 * own answer (`card-deferred-when.json`); the write leaves as the server receives it.
 */
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'

import card from '../fixtures/server/card-deferred-when.json'
import cardWatched from '../fixtures/server/card-watched-outside.json'
import {
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const APPLY = '/api/planning/work-item/apply'
type PutOff = NonNullable<WorkItem['deferred']>

function served(answer: unknown): WorkItem {
  const read = validatePlanningWorkItemPayload(structuredClone(answer))
  if (read.state.status !== 'ready') throw new Error('the card read is not ready')
  return read.state.payload.work_item
}

/** The card as the server answers it, with moments of its own, which the fixture levels. */
function waiting(change: (put: PutOff) => Partial<PutOff> = () => ({})): WorkItem {
  const item = served(card)
  const put = item.deferred
  if (!put?.when?.checked) throw new Error('the card waits for no checked condition')
  const checked = { ...put.when.checked, at: '2026-12-24T11:05:00Z' }
  const deferred = {
    ...put,
    until: '2099-01-01T00:00:00Z',
    when: { ...put.when, checked },
  }
  return { ...item, deferred: { ...deferred, ...change(deferred) } }
}
const failing = { error: null, error_message: null, error_since: null }
const read = (put: PutOff): PutOff['when'] =>
  put.when?.checked ? { ...put.when, checked: { ...put.when.checked, ...failing } } : null
/** The panel of the «i» after the state; it stands at the page's end, over the card. */
const panel = () => new DOMWrapper(document.body).get('.info-tip-panel')
const line = () => panel().get('[data-put-off="line"]').text().replaceAll(/\s+/gu, ' ')
const drop = '[data-put-off="drop"]'

/** The card with what the «i» after its state says open. */
async function asked(item: WorkItem) {
  const wrapper = mountInspector(item)
  await flushPromises()
  await wrapper.get('[data-fact="state"] .info-tip-trigger').trigger('click')
  await flushPromises()
  return wrapper
}

describe('work put off until a condition', () => {
  useInspectorHarness()

  it('says what it waits for, what stands there, the latest day, and what then', async () => {
    serveWrites({})
    const wrapper = await asked(waiting((put) => ({ when: read(put) })))
    expect(line()).toMatch(
      /^Waits: when npm has made-up 27\.0\.0 or newer · now 26\.19\.0 · checked Dec 24, \d\d:05(?: [AP]M)? · by January 1, 2099 at the latest · then back to work$/u,
    )
    expect(panel().get('[data-put-off="reason"]').text()).toBe("Waits for the vendor's release.")
    expect(panel().attributes('aria-label')).toBe('Waits: when npm has made-up 27.0.0 or newer')
    wrapper.unmount()
  })

  it('says since when and why it cannot be read, and keeps what was last seen', async () => {
    serveWrites({})
    const wrapper = await asked(waiting())
    expect(line()).toContain(' · now 26.19.0 · checked ')
    expect(line()).toMatch(/ · cannot be read since [^:]+:\d\d[^:]*: it could not be reached · /u)
    wrapper.unmount()
  })

  it('draws a site’s words as plain text', async () => {
    serveWrites({})
    const wrapper = await asked(
      waiting((put) => {
        const checked = read(put)?.checked
        if (!put.when || !checked) throw new Error('no checks')
        const title = '**Sale** [here](https://site.example)'
        const seen_message = { key: 'page' as const, values: { title } }
        return { when: { ...put.when, checked: { ...checked, seen_message } } }
      }),
    )
    const seen = panel().findAll('[data-put-off="checked"]')
    expect(seen).toHaveLength(2)
    expect(seen[0].text()).toContain('**Sale** [here](https://site.example)')
    expect(seen[0].find('a').exists()).toBe(false)
    wrapper.unmount()
  })

  it('takes the condition off after one question, and keeps the day and the count', async () => {
    const writes = serveWrites({ [APPLY]: () => json({}) })
    const wrapper = await asked(waiting(() => ({ until_comments: 2 })))
    await panel().get(drop).trigger('click')
    const question = panel().get('.confirm-strip')
    expect(question.text()).toContain('stays put off until January 1, 2099')
    expect(writes).toHaveLength(0)
    await question.get('.confirm-cancel').trigger('click')
    expect(panel().find('.confirm-strip').exists()).toBe(false)
    expect(writes).toHaveLength(0)

    await panel().get(drop).trigger('click')
    vi.mocked(fetchWorkItem).mockResolvedValue({ ...waiting(() => ({ when: null })), revision: 99 })
    await panel().get('.confirm-strip .confirm-go').trigger('click')
    await flushPromises()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({
      path: APPLY,
      body: { defer: { until: '2099-01-01T00:00:00Z or 2 comments' } },
    })
    expect(line()).toMatch(/^Put off until January 1, 2099 · then back to work$/u)
    expect(panel().find(drop).exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers nothing to press once it came', async () => {
    serveWrites({})
    const came = await asked(waiting(() => ({ reached_at: '2026-12-24T12:00:00Z' })))
    expect(line()).toBe(
      'Waits: when npm has made-up 27.0.0 or newer · by January 1, 2099 at the latest',
    )
    expect(panel().find(drop).exists()).toBe(false)
    came.unmount()
  })

  it('says in a watch’s row what stands there and why it cannot be read', async () => {
    serveWrites({})
    const wrapper = mountInspector(served(cardWatched))
    await flushPromises()
    const checks = wrapper.findAll('[data-watch-part="checked"]').map((part) => part.text())
    expect(checks).toHaveLength(3)
    expect(checks[0]).toMatch(/^now 1 of 2 checks finished · checked /u)
    expect(checks[1]).toMatch(/^now «building» · checked /u)
    expect(checks[2]).toMatch(
      /^now the page answers: Shop · .+: site\.example is no public address$/u,
    )
    wrapper.unmount()
  })
})
