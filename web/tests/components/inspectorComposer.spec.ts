/**
 * The card's composer: a comment, written in the markdown editor, previewed as
 * the thread will draw it, sent with Ctrl+Enter. There is no second kind of entry
 * to choose: a work report is what agents write through their tools, and the one
 * a person writes is the outcome a closing move asks for.
 */

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'

import { commentWorkItem, publishWorkItemReport } from '@/shared/api/planningApi.ts'
import { UUID } from '@/shared/api/platformApiGuards.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture as record, value } from '../fixtures/workItem.ts'
import { withSecurityBootstrap } from '../support/request.ts'

/** The card read again after a write. */
const reread = () => Promise.resolve()

vi.mock('@/shared/api/planningApi.ts', async (load) => {
  const api = await load<typeof import('@/shared/api/planningApi.ts')>()
  return { ...api, commentWorkItem: vi.fn(api.commentWorkItem), publishWorkItemReport: vi.fn() }
})

afterEach(() => vi.unstubAllGlobals())

function mountComposer() {
  return mount(InspectorDiscussion, {
    props: { reread, item: record('Task', 3), writable: true },
    global: { plugins: [createAppI18n('en')] },
  })
}

const labels = (wrapper: ReturnType<typeof mountComposer>) =>
  wrapper.findAll('form textarea').map((field) => field.attributes('aria-label'))

describe('the card composer', () => {
  beforeEach(() => {
    vi.mocked(commentWorkItem).mockReset().mockResolvedValue()
    vi.mocked(publishWorkItemReport).mockReset()
  })

  it('writes a comment and offers nothing else to write', () => {
    const wrapper = mountComposer()
    expect(labels(wrapper)).toEqual(['Comment'])
    expect(wrapper.text()).not.toContain('Work report')
    expect(wrapper.find('form input[type="checkbox"]').exists()).toBe(false)
    expect(wrapper.findAll('form [role="radiogroup"][aria-label="What to publish"]')).toHaveLength(
      0,
    )
    // The section's heading names the field, so the label is left to a reader.
    const shown = wrapper.findAll('form label').filter((label) => !label.classes('visually-hidden'))
    expect(shown).toHaveLength(0)
    expect(wrapper.get('button[type="submit"]').text()).toBe('Add note')
  })

  it('previews the text as the thread will draw it and keeps the draft for writing on', async () => {
    const wrapper = mountComposer()
    await wrapper.get('textarea').setValue('**Done**, see <b>raw</b>')
    await getButton(wrapper, 'Preview').trigger('click')
    expect(wrapper.get('textarea').element.closest('[inert]')).not.toBeNull()
    expect(wrapper.get('form strong').text()).toBe('Done')
    expect(wrapper.find('form b').exists()).toBe(false)
    await getButton(wrapper, 'Write').trigger('click')
    expect(wrapper.get('textarea').element.closest('[inert]')).toBeNull()
    expect(value(wrapper, 'Comment')).toBe('**Done**, see <b>raw</b>')
  })

  it('sends a comment with Ctrl+Enter from the field, exactly as it was written', async () => {
    const wrapper = mountComposer()
    await wrapper.get('textarea').setValue('    indented\nLooks right\n')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(commentWorkItem).toHaveBeenCalledExactlyOnceWith({
      id: '00000000-0000-4000-8000-000000000320',
      intent_id: expect.stringMatching(UUID),
      body: '    indented\nLooks right\n',
    })
    expect(publishWorkItemReport).not.toHaveBeenCalled()
  })

  it('does not send a comment of nothing but space', async () => {
    const wrapper = mountComposer()
    await wrapper.get('textarea').setValue('  \n ')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(commentWorkItem).not.toHaveBeenCalled()
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it('puts a refused comment’s reason and the way to recover in the editor’s foot', async () => {
    const wrapper = mountComposer()
    await wrapper.get('textarea').setValue('A draft')
    // A typed server refusal permits editing. A bare HTTP status is an unknown result.
    vi.mocked(commentWorkItem).mockReset()
    vi.stubGlobal(
      'fetch',
      withSecurityBootstrap(async () =>
        Response.json(
          { error: { code: 'revision_conflict', message: 'conflict' } },
          { status: 409 },
        ),
      ),
    )
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const foot = wrapper.get('.markdown-foot')
    expect(foot.get('[role="alert"]').text()).toContain('The task changed.')
    expect(foot.text()).toContain('Refresh task')
    expect(foot.text()).not.toContain('Ctrl+Enter')
    expect(value(wrapper, 'Comment')).toBe('A draft')
    await getButton(wrapper, 'Refresh task').trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })
})
