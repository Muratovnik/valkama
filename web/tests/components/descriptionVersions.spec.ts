/**
 * The history of a description: what the server's answer lists stands as versions to open,
 * compare and restore. The answer goes through the real contract, which refuses it whole.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import DescriptionVersions from '@/widgets/work-item-inspector/components/DescriptionVersions.vue'

import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

const item = { ...workItemFixture('Rollout', 3), description: 'The text now' }

/** What the server answers the panel's read with after `failing` refusals, and the panel opened. */
async function openOn(versions: { description: string; revision: number }[], failing = 0) {
  const answer = {
    interface_version: 'valkama-planning-api',
    work_item: {
      reference: item.reference,
      revision: item.revision,
      description_versions: versions.map((version) => ({
        ...version,
        replaced_by: 'owner',
        replaced_at: '2024-01-05T18:00:00.000Z',
      })),
    },
  }
  const reads = vi.fn(async () => Response.json(answer))
  for (let refused = 0; refused < failing; refused += 1)
    reads.mockImplementationOnce(async () => new Response('', { status: 503 }))
  vi.stubGlobal('fetch', reads)
  const wrapper = mount(DescriptionVersions, {
    props: { item, open: false, reread: async () => {} },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
  await wrapper.setProps({ open: true })
  await flushPromises()
  return wrapper
}

afterEach(() => vi.unstubAllGlobals())

// A new item stands at revision 0, and an edit of its first text keeps that text under it.
it('lists the first text of an item, replaced at revision 0, and opens it', async () => {
  const wrapper = await openOn([
    { revision: 2, description: 'The second text' },
    { revision: 0, description: 'The first text' },
  ])
  expect(wrapper.text()).not.toContain(messages.en.workItem.versions.unavailable)
  const versions = wrapper.findAll('button[aria-expanded]')
  expect(versions).toHaveLength(2)
  await versions[1]?.trigger('click')
  expect(wrapper.findAll('.version-text').map((text) => text.text())).toEqual([
    'The text now',
    'The first text',
  ])
})

it('reads a history that failed again by a press, with the section still open', async () => {
  const wrapper = await openOn([{ revision: 2, description: 'The second text' }], 1)
  expect(wrapper.get('[role="status"]').text()).toContain('The history could not be read.')
  expect(wrapper.findAll('button[aria-expanded]')).toHaveLength(0)
  await wrapper.get('[role="status"] button').trigger('click')
  await flushPromises()
  expect(wrapper.findAll('button[aria-expanded]')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('The history could not be read.')
})

it('says that there is no earlier text rather than that the history failed', async () => {
  const wrapper = await openOn([])
  expect(wrapper.get('[role="status"]').text()).toBe(messages.en.workItem.versions.empty)
})
