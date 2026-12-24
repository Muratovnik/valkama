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

/** What the server answers the panel's read with, and the panel opened on it. */
async function openOn(versions: { description: string; revision: number }[]) {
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
  vi.stubGlobal('fetch', async () => Response.json(answer))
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

it('says that there is no earlier text rather than that the history failed', async () => {
  const wrapper = await openOn([])
  expect(wrapper.get('[role="status"]').text()).toBe(messages.en.workItem.versions.empty)
})
