/** Server responses for the Volumes commit list and a delayed write. */
import { flushPromises } from '@vue/test-utils'
import { vi } from 'vitest'

import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

import { requestUrl } from '../support/request.ts'
import { VOLUMES_STORE, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { json, mountPage, SPACE } from './volumesPageHost.ts'
import type { Page, Route } from './volumesPageHost.ts'

export const commitsNumber = (page: Page) => page.get('[data-number="commits"]')

export async function openList(page: Page) {
  await flushPromises()
  await commitsNumber(page).trigger('click')
  await flushPromises()
}

/** The choices the field actually offers after a search in this row. */
export async function cardChoices(page: Page, hash: string, words: string) {
  vi.useFakeTimers()
  await page.get(`[data-commit="${hash}"] .volumes-commit-attach`).trigger('click')
  const field = page.findComponent(SearchCombobox)
  field.vm.$emit('search', words)
  await vi.advanceTimersByTimeAsync(250)
  vi.useRealTimers()
  await flushPromises()
  return (field.props() as { options: { label: string; value: string }[] }).options
}

/** Choose a card only if the search offered it. */
export async function chooseCard(page: Page, hash: string, words: string, reference: string) {
  const offered = await cardChoices(page, hash, words)
  if (!offered.some((option) => option.value === reference)) throw new Error('Card not offered')
  page.getComponent(SearchCombobox).vm.$emit('update:modelValue', reference)
  await flushPromises()
  return offered
}

const commit = (hash: string, subject: string, repository: string | null = 'alpha') => ({
  repository,
  display_name: repository === null ? null : 'Alpha',
  hash,
  subject,
  committed_at: '2026-03-02T10:00:00Z',
  session: 'c0ffee00-1111-4222-8333-444455556666',
  agent: null,
  client: 'claude',
  reported_at: '2026-03-02T10:00:05Z',
})

const OTHER = { data_scope_id: VOLUMES_STORE, space_key: 'ALPHA' }

/** A search row of `space`, open or closed, as the global search answers it. */
const found = (reference: string, space: typeof OTHER, open: boolean) => ({
  target: { space_ref: space, reference, writable: space.data_scope_id === VOLUMES_STORE },
  item: {
    work_item_id: `00000000-0000-4000-8000-0000000000${reference.slice(-2)}`,
    planning_space_id: '00000000-0000-4000-8000-000000000001',
    reference,
    title: space.data_scope_id === VOLUMES_STORE ? `Card ${reference}` : 'Mirror card',
    state: { name: open ? 'Dev' : 'Done' },
    open,
    container_state: null,
    claim_ref: '',
  },
})

const mirror = found(
  'MAIN-41',
  { data_scope_id: '00000000-0000-4000-8000-0000000000bb', space_key: 'MAIN' },
  true,
)
const searchMatches = [
  mirror,
  found('MAIN-41', { ...OTHER, space_key: 'MAIN' }, false),
  found('ALPHA-42', OTHER, true),
]

function searchAnswer(url: URL) {
  return json({
    interface_version: 'valkama-planning-search',
    query: url.searchParams.get('q'),
    limit: 50,
    has_more: false,
    items: url.searchParams.get('q') === 'mirror' ? [mirror] : searchMatches,
    coverage: [],
  })
}

/** A card record resolves the abbreviated hash and carries the manual attribution. */
const attached = (hash: string, repository: string) => ({
  repository,
  display_name: null,
  hash: hash.padEnd(40, '0'),
  subject: 'Fix the parser',
  committed_at: '2026-03-02T10:00:00Z',
  agent: null,
  session: null,
  attached_by: 'manual',
  label: '',
})

/** The server of the commits: their list, the search and the attach, each call kept. */
export function commitsServer(
  options: {
    failNextRead?: boolean
    failPeriod?: boolean
    listFails?: boolean
    refuse?: string
    rewritten?: boolean
    shown?: number
  } = {},
) {
  const items = [commit('abcdef0123', 'Fix the parser'), commit('1234567890', '', null)]
  const lists: URLSearchParams[] = []
  const attaches: unknown[] = []
  const route: Route = (url, init) => {
    if (options.failPeriod && url.pathname === '/api/planning/volumes')
      return json({ error: { code: 'unavailable', message: 'busy' } }, 503)
    if (url.pathname === '/api/planning/commits/unattached') {
      lists.push(url.searchParams)
      return options.listFails || (options.failNextRead && lists.length === 2)
        ? json({ error: { code: 'unavailable', message: 'busy' } }, 503)
        : json({ total: items.length, items: items.slice(0, options.shown) })
    }
    if (url.pathname === '/api/modules/planning/search') return searchAnswer(url)
    if (url.pathname === '/api/planning/work-item/commit') {
      const body = JSON.parse(init?.body as string) as {
        hash: string
        reference: string
        repository: string
      }
      attaches.push(body)
      if (options.refuse)
        return json({ error: { code: 'invalid_request', message: options.refuse } }, 400)
      const index = items.findIndex(
        (one) => one.hash === body.hash && one.repository === body.repository,
      )
      if (index < 0)
        return json({ error: { code: 'invalid_request', message: 'Commit absent' } }, 400)
      items.splice(index, 1)
      return json({
        reference: body.reference,
        revision: 4,
        commit: options.rewritten ? null : attached(body.hash, body.repository),
        changed: true,
      })
    }
    return null
  }
  return { attaches, lists, route, items }
}

/** The page's read: its number of commits on no card is the list's length as it stands. */
export function pageOf(server: ReturnType<typeof commitsServer>, scope = SPACE) {
  const double = volumesDouble(() =>
    volumesAnswer({
      categories: { ready: 1 },
      space: scope.kind === 'space' ? 'MAIN' : null,
      unattached: server.items.length,
    }),
  )
  return { double, page: mountPage(double, scope, { other: server.route }) }
}

/** Delay only the attach reply, after the server double has decided the result. */
export function holdAttach(
  loss?: 'offline' | 'invalid' | 'server' | 'mismatch' | 'hash' | 'repository',
) {
  const request = globalThis.fetch
  let finish!: () => void
  const wait = new Promise<void>((resolve) => {
    finish = resolve
  })
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const answer = await request(input, init)
      if (requestUrl(input) !== '/api/planning/work-item/commit') return answer
      await wait
      if (loss === 'offline') throw new TypeError('Connection lost after the attach')
      if (loss === 'server') return json({}, 500)
      if (loss === 'invalid') return json({})
      if (loss === 'hash' || loss === 'repository')
        return json({
          reference: 'MAIN-41',
          revision: 4,
          changed: true,
          commit: attached(
            loss === 'hash' ? 'abcdef0234' : 'abcdef0123',
            loss === 'repository' ? 'beta' : 'alpha',
          ),
        })
      if (loss === 'mismatch')
        return json({ reference: 'MAIN-99', revision: 4, commit: null, changed: true })
      return answer
    }),
  )
  return finish
}
