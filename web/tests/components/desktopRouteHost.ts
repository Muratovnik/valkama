/** Desktop addresses and the real fallback panel, with replies released by the test. */
import { effectScope } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, onTestFinished, vi } from 'vitest'

import { usePlatformNavigation } from '@/app/composables/usePlatformNavigation.ts'

import WorkItemLinkPanel from '@/features/work-item-link/WorkItemLinkPanel.vue'

import { messages } from '@/shared/i18n/index.ts'

import { finderResponse, finderTarget } from '../support/globalFinder.ts'
import { requestUrl } from '../support/request.ts'

export function desktopRoutes(unavailable?: string) {
  let failed = false
  const deliver = new Map<string, (response: Response) => void>()
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(
      (input) =>
        new Promise((resolve, reject) => {
          const path = new URL(requestUrl(input), location.origin).pathname
          if (!failed && path === unavailable) {
            failed = true
            reject(new TypeError('offline'))
          } else deliver.set(path, resolve)
        }),
    ),
  )
  let open!: (route: string) => void
  window.valkamaDesktop = {
    onOpenRoute: (listener) => {
      open = listener
    },
  }
  const scope = effectScope()
  const navigation = scope.run(() => usePlatformNavigation(() => 'invalid'))
  onTestFinished(() => scope.stop())
  return { deliver, open, navigation, dispose: () => scope.stop() }
}

export const LINK = '/open/TASK-7'
const SEARCH = '/api/modules/planning/search'

// The fixture is ASCII. The address carries its sorted, unpadded JSON in base64url.
const { space_ref } = finderTarget()
export const foundSpace = { module_id: 'planning', scope: { kind: 'space', space_ref } }
export const foundCard = {
  ...foundSpace,
  entity: {
    kind: 'work-item',
    resource_id: btoa(JSON.stringify({ reference: 'TASK-7', space_ref })).replace(/=+$/u, ''),
  },
}

/** Exercise the actual panel and both of its shell handlers after a failed redirect. */
export async function pendingLink(order = '') {
  const { open, deliver, navigation } = desktopRoutes(LINK)
  if (!navigation) throw new Error('missing navigation')
  open(`${LINK}?in=browser${order}`)
  await flushPromises()
  expect(navigation.workItemLink.value).toBe('TASK-7')
  const panel = mount(WorkItemLinkPanel, {
    props: { text: 'TASK-7', onFound: navigation.openLinkedCard, onGo: navigation.writeRoute },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })],
    },
  })
  onTestFinished(() => panel.unmount())
  expect(deliver.has(SEARCH)).toBe(true)
  function answer(body: unknown = finderResponse('TASK-7'), status = 200) {
    deliver.get(SEARCH)?.(new Response(JSON.stringify(body), { status }))
  }
  return { answer, panel, open, deliver, navigation }
}
