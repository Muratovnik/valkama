import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'

import InspectorAgents from '@/widgets/work-item-inspector/components/InspectorAgents.vue'

import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

export function agent(overrides: Partial<WorkItemAgent> = {}): WorkItemAgent {
  return {
    agent_id: 'a4d2c8f1e0b3a297',
    session_id: 'parent',
    agent_type: 'Explore',
    label: 'Check the export',
    started_at: '2026-11-02T11:00:00Z',
    last_activity_at: '2026-11-02T11:29:00Z',
    ended_at: null,
    steps: [],
    link: 'exact',
    coordinator_items: null,
    ...overrides,
  }
}

const utcFormats = {
  clock: { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' },
  day: { month: 'short', day: '2-digit', timeZone: 'UTC' },
  activity: { year: 'numeric', month: 'short', day: '2-digit', timeZone: 'UTC' },
} as const
const datetimeFormats = { en: utcFormats, ru: utcFormats }

export function mountAgents(agents: WorkItemAgent[], locale: 'en' | 'ru' = 'en') {
  const i18n = createI18n({ legacy: false, locale, messages, pluralRules, datetimeFormats })
  return mount(InspectorAgents, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { agents },
  })
}

export const row = (wrapper: ReturnType<typeof mountAgents>, index = 0) =>
  wrapper
    .findAll('.agent')
    [index].text()
    .replaceAll(/[ \t\n]+/gu, ' ')
