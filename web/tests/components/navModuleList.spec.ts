import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import NavModuleList from '@/widgets/app-nav/components/NavModuleList.vue'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { messages } from '@/shared/i18n/index.ts'

function manifest(moduleId: string, titleKey: string): ModuleManifest {
  return {
    icon_key: 'work',
    module_id: moduleId,
    navigation_group: 'work',
    title_key: titleKey,
  } as ModuleManifest
}

const planning = manifest('planning', 'platform.modules.planning')
const sessions = manifest('sessions', 'platform.modules.sessions')

function mountList(modules: ModuleManifest[]) {
  return mount(NavModuleList, {
    props: { active: 'planning', modules },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
    },
  })
}

it('says in words what the dot of an entry stands for, and draws none without them', async () => {
  const list = mountList([planning, sessions])
  const entry = () => list.get('.module-sessions')
  expect(list.find('.nav-item-signal').exists()).toBe(false)
  await list.setProps({ signals: { sessions: 'Two things nobody has looked at' } } as object)
  expect(list.findAll('.nav-item-signal')).toHaveLength(1)
  expect(entry().find('.nav-item-signal').attributes('aria-hidden')).toBe('true')
  expect(entry().attributes('data-tooltip')).toContain('Two things nobody has looked at')
})
