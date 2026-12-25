import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import WorkBrief from '@/entities/work-item/components/WorkBrief.vue'
import { workBrief } from '@/entities/work-item/utils/workBrief.ts'

import { messages } from '@/shared/i18n/index.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'

import { workItemFixture } from '../fixtures/workItem.ts'
import { present } from '../support/present.ts'

const locale = () => createI18n({ legacy: false, locale: 'en', messages })
function assignment() {
  const item = workItemFixture('Render reports', 7)
  const report = { done: 'Private report contents', next: 'Verify the published layout' }
  item.summary = report
  item.summary_comment_id = 12
  item.checklist = [
    {
      id: '00000000-0000-4000-8000-000000000300',
      text: 'Check the long title',
      done: false,
      claimed_by: '',
      done_by: '',
      by_previous_holder: false,
    },
  ]
  item.comments = [
    {
      id: 12,
      kind: 'report',
      report,
      author: 'worker',
      at: item.updated_at,
      body: 'private discussion',
      by_person: false,
      reply_to: null,
      reply_to_request: null,
    },
  ]
  item.events = [
    {
      action: 'summarized',
      detail: 'selected',
      author: 'worker',
      at: item.updated_at,
      identity: { state: 'unconfirmed', source: null, session_id: null, agent_id: null },
    },
  ]
  return item
}
afterEach(() => vi.unstubAllGlobals())
describe('local work brief', () => {
  it('uses the selected current next step, number, conditions and exact source without copying discussion', () => {
    const item = assignment()
    const t = locale().global.t
    const summary = present(item.summary, 'selected report')
    const text = workBrief(item, 'http://localhost:8642', t)
    expect(text).toContain('QA-320')
    expect(text).toContain('/open/QA-320')
    expect(text).toContain('Check the long title')
    expect(text).toContain(summary.next)
    expect(text).not.toContain('private discussion')
    expect(text).not.toContain('Private report contents')
    const target = {
      space_ref: { data_scope_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', space_key: 'QA' },
      reference: item.reference,
      writable: false,
    }
    expect(workBrief(item, 'http://localhost:8642', t, target)).not.toContain('/open/QA-320')
    item.updated_at = '2026-10-01T10:00:00Z'
    expect(workBrief(item, 'http://localhost:8642', t)).not.toContain(summary.next)
    expect(workBrief(item, 'http://localhost:8642', t)).toContain('Read the task again')
  })
  it('copies just the edited preview only after an explicit press', async () => {
    const item = assignment()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal(
      'navigator',
      new Proxy(navigator, {
        get: (target, key) => (key === 'clipboard' ? { writeText } : Reflect.get(target, key)),
      }),
    )
    const panel = mount(WorkBrief, {
      props: { item },
      global: { plugins: [locale()], stubs: { teleport: true } },
    })
    expect(panel.text()).toContain('Prepare handoff text')
    expect(writeText).not.toHaveBeenCalled()
    const lost = () => panel.getComponent(DialogFrame).props('unsaved')
    expect(lost()).toBe(false)
    await panel.get('textarea').setValue('QA-320 · redacted')
    expect(lost()).toBe(true)
    await present(panel.findAll('button').at(-1), 'copy preview').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('QA-320 · redacted')
    // Copied, the words are on the clipboard, and the window may go.
    expect(lost()).toBe(false)
    await panel.setProps({ item: { ...item, revision: 8 } })
    expect(panel.text()).toContain('The task changed')
    panel.unmount()
  })
})
