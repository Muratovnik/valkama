import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import ContextSkillProfile from '@/pages/analytics/components/ContextSkillProfile.vue'

import { profileAnswer } from '../fixtures/skillProfile.ts'
import { deferred } from '../fixtures/workItem.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['en', 'Manual use only', 'Plugin · Enabled → Disabled', 'Bundled skills · Disabled → Enabled'],
  [
    'ru',
    'Только ручной вызов',
    'Плагин · Включён → Выключен',
    'Набор встроенных навыков · Выключен → Включён',
  ],
] as const)(
  'previews the group switch separately from individual restrictions in %s',
  async (locale, manual, plugin, bundle) => {
    const answer = profileAnswer('sample')
    const codex = answer.profile.clients[1]
    const first = codex?.entries[0]
    if (!codex || !first) throw new Error('Expected the Codex installations')
    codex.entries = [
      {
        ...first,
        state: 'off',
        source: 'bundled',
        location: 'skills/.system/write/SKILL.md',
        rule: 'project',
      },
    ]
    const reading = vi.fn<typeof fetch>().mockResolvedValue(Response.json(answer))
    vi.stubGlobal('fetch', reading)
    const panel = mount(ContextSkillProfile, {
      props: { project: 'sample', anew: false, read: { status: 'failed' } },
      global: { plugins: [analyticsI18n(locale)] },
    })
    try {
      await panel.get('button[aria-expanded]').trigger('click')
      await flushPromises()
      const claudeList = panel.get('ul[aria-label="Claude Code"]')
      expect(claudeList.text()).toContain('plugins/cache/examples/handbook/1/skills/write/SKILL.md')
      expect(claudeList.findAll('.slash-break').map((part) => part.text())).toEqual([
        'handbook:',
        'plugins/',
        'cache/',
        'examples/',
        'handbook/',
        '1/',
        'skills/',
        'write/',
      ])
      await claudeList.get('button').trigger('click')
      expect(claudeList.text()).toContain(manual)
      expect(claudeList.get('[role="status"]').text()).toContain(plugin)
      const codexList = panel.get('ul[aria-label="Codex"]')
      await codexList.get('button').trigger('click')
      expect(codexList.get('[role="status"]').text()).toContain(bundle)
      expect(reading).toHaveBeenCalledTimes(1)
    } finally {
      panel.unmount()
    }
  },
)

it('keeps refresh focusable, ignores repeated presses and respects focus moving away', async () => {
  const later = deferred<Response>()
  const reading = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(profileAnswer('sample')))
    .mockReturnValue(later.promise)
  vi.stubGlobal('fetch', reading)
  const panel = mount(ContextSkillProfile, {
    attachTo: document.body,
    props: { project: 'sample', anew: false, read: { status: 'failed' } },
    global: { plugins: [analyticsI18n()] },
  })
  try {
    await panel.get('button[aria-expanded]').trigger('click')
    await flushPromises()
    const refresh = panel.get<HTMLButtonElement>('.profile-controls button')
    expect(refresh.text()).toBe('Refresh settings')
    refresh.element.focus()
    await refresh.trigger('click')
    expect(refresh.element.disabled).toBe(false)
    expect(refresh.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(refresh.element)
    await refresh.trigger('click')
    expect(reading).toHaveBeenCalledTimes(2)
    const search = panel.get<HTMLInputElement>('input[type="search"]')
    search.element.focus()
    later.resolve(Response.json(profileAnswer('sample')))
    await flushPromises()
    expect(document.activeElement).toBe(search.element)
    expect(refresh.attributes('aria-disabled')).not.toBe('true')
  } finally {
    panel.unmount()
  }
})

it('discards a late reply from the previous project even if the client ignores cancellation', async () => {
  const earlier = deferred<Response>()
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
