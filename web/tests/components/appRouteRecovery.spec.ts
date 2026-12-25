import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import AppRouteRecovery from '@/app/components/AppRouteRecovery.vue'

import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { messages } from '@/shared/i18n/index.ts'

function mountRecovery(props: Omit<InstanceType<typeof AppRouteRecovery>['$props'], 'modules'>) {
  return mount(AppRouteRecovery, {
    props: { ...props, modules: OFFLINE_MODULE_FALLBACK },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
    },
  })
}

describe('route recovery actions', () => {
  it('offers home for a route failure without rendering a no-op retry', () => {
    const wrapper = mountRecovery({ failure: 'Invalid route', pending: false, unavailable: null })
    expect(wrapper.text()).toContain('Go to the home page')
    expect(wrapper.text()).not.toContain('Retry')
    // The page has no other main region, so it is the one a landmark jump reaches.
    expect(wrapper.element.tagName).toBe('MAIN')
  })

  it('reads an address that names nothing as absence, not as an outage', () => {
    const lost = mountRecovery({
      failure: 'Section not found: there is nothing at this address in Valkama.',
      pending: false,
      unavailable: null,
    })
    expect(lost.text()).not.toContain('Unavailable')
    expect(lost.find('[data-tone="danger"]').exists()).toBe(false)
    expect(lost.text()).toContain('Section not found: there is nothing at this address in Valkama.')
    const typed = mountRecovery({
      failure: { code: 'request_failed', retryable: true, status: 500 },
      pending: false,
      unavailable: null,
    })
    expect(typed.text()).toContain('Unavailable')
  })

  it('localizes typed module failures without presenting raw diagnostic detail', () => {
    const wrapper = mountRecovery({
      failure: {
        code: 'request_failed',
        detail: 'DISTINCT backend prose C:\\private\\module.log',
        retryable: true,
        status: 500,
      },
      pending: false,
      unavailable: null,
    })

    expect(wrapper.text()).toContain('The local service did not complete the request.')
    expect(wrapper.text()).not.toContain('DISTINCT backend prose')
    expect(wrapper.text()).not.toContain('module.log')
  })

  it('offers registered modules for unavailable routes without rendering a no-op retry', () => {
    const wrapper = mountRecovery({
      failure: '',
      pending: false,
      unavailable: {
        input_module_id: 'missing',
        input_scope: { kind: 'global' },
        reason: 'unknown-module',
        recovery: { available_modules: ['planning', 'sessions'], kind: 'choose-module' },
        status: 'unavailable',
      },
    })
    expect(wrapper.findAll('.recovery-choice')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Retry')
    expect(wrapper.text()).not.toContain('Unavailable')
  })

  it('names every section as the navigation does, and never by the key of its name', () => {
    const wrapper = mountRecovery({
      failure: '',
      pending: false,
      unavailable: {
        input_module_id: 'missing',
        input_scope: { kind: 'global' },
        reason: 'unknown-module',
        recovery: {
          available_modules: ['analytics', 'planning', 'requests', 'settings'],
          kind: 'choose-module',
        },
        status: 'unavailable',
      },
    })
    expect(wrapper.findAll('.recovery-choice').map((choice) => choice.text())).toEqual([
      'Analytics',
      'Home',
      'Needs my answer',
      'Settings',
    ])
    // One nothing knows goes as the address wrote it, so that a mistyped link can be put right.
    expect(wrapper.text()).toContain('Section “missing” not found.')
  })

  it.each(['unsupported-view', 'unsupported-scope', 'incompatible-entity'] as const)(
    'names the module once, in one sentence, when it cannot open a route (%s)',
    (reason) => {
      const wrapper = mountRecovery({
        failure: '',
        pending: false,
        unavailable: {
          input_module_id: 'planning',
          input_scope: { kind: 'global' },
          reason,
          recovery: { available_modules: ['planning'], kind: 'choose-module' },
          status: 'unavailable',
        },
      })
      expect(wrapper.text()).toContain(
        'The “Home” section cannot open this address in the chosen space.',
      )
      expect(wrapper.text()).not.toContain('.:')
    },
  )
})
