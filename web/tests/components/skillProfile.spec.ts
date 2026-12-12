import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import ContextSkillProfile from '@/pages/analytics/components/ContextSkillProfile.vue'

import { profileAnswer } from '../fixtures/skillProfile.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

afterEach(() => vi.unstubAllGlobals())

it('discards a late reply from the previous project even if the client ignores cancellation', async () => {
  const earlier = Promise.withResolvers<Response>()
  const latest = profileAnswer('next')
  const forNext = latest.profile.clients[0]
  if (!forNext) throw new Error('Expected the Claude Code client')
  forNext.status = 'absent'
  forNext.entries = []
  const reading = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(earlier.promise)
    .mockResolvedValueOnce(Response.json(latest))
  vi.stubGlobal('fetch', reading)
  const panel = mount(ContextSkillProfile, {
    props: { project: 'before', anew: false, read: { status: 'failed' } },
    global: { plugins: [analyticsI18n()] },
  })
  try {
    await panel.get('button[aria-expanded]').trigger('click')
    expect(panel.text()).toContain('Reading skill settings')
    await panel.setProps({ project: 'next' })
    await flushPromises()
    expect(panel.text()).toContain('Client folder not found')
    expect(panel.text()).toContain('release-notes')
    earlier.resolve(Response.json(profileAnswer('before')))
    await flushPromises()
    expect(panel.text()).toContain('Client folder not found')
    expect(reading).toHaveBeenCalledTimes(2)
    await panel.setProps({ project: '' })
    expect(panel.text()).toContain('Choose a project')
    expect(panel.text()).not.toContain('release-notes')
    expect(reading).toHaveBeenCalledTimes(2)
  } finally {
    panel.unmount()
  }
})
