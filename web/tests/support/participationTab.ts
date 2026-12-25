import { defineComponent, h } from 'vue'
import type { Component, Ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { vi } from 'vitest'

import SettingsParticipation from '@/pages/settings/components/SettingsParticipation.vue'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

import readModel from '../fixtures/server/planning-read-model.json'
import { participationDouble } from './participationDouble.ts'
import type { ParticipationDoubleState, Write } from './participationDouble.ts'
import { spaceFrameOf } from './spaceFrame.ts'

type Answer = { body: unknown; status: number }
type Double = ReturnType<typeof participationDouble>
type ScopedWrite = Omit<Write, 'space'> & { space: PlanningSpaceRef | null }
/** `failReads`: how many participation reads fail before one is answered. */
type ServeOptions = {
  failReads?: number
  hold?: boolean
  launch?: () => Answer
  /** Answers a read of the space, which holds its labels, instead of the fixture. */
  readSpace?: (key: string) => Promise<Answer>
}

export const SPACE = { data_scope_id: '00000000-0000-4000-8000-000000000001', space_key: 'MAIN' }
export const ATTACHED = { data_scope_id: '10000000-0000-4000-8000-000000000001', space_key: 'MAIN' }
export const REFUSED = (message: string): Answer => ({
  status: 400,
  body: { error: { code: 'invalid', message } },
})

/** The space's own read, without its items: the launch place and the labels they carry. */
export const spaceRead = spaceFrameOf(readModel)
const attachedSpace = {
  ...spaceRead,
  planning_space: { ...readModel.planning_space, launch_place: 'item_project' },
}
const isAttached = (url: URL) => url.searchParams.get('data_scope_id') === ATTACHED.data_scope_id

function json({ body, status }: Answer) {
  return new Response(JSON.stringify(body), { status })
}

/**
 * The server: exact participation and launch place reads per store, and writes answered by
 * the primary store. With `hold` a participation write waits until the test releases it.
 */
function serve(double: Double, options: ServeOptions) {
  let failedReads = 0
  const held: { release: (answer?: Answer) => void }[] = []
  const launches: ScopedWrite[] = []
  const writes: ScopedWrite[] = []
  const attached = participationDouble({ own: { MAIN: { goal_close: 'human' } } })

  function read(url: URL) {
    if (failedReads < (options.failReads ?? 0)) {
      failedReads += 1
      return json({ status: 503, body: { error: { code: 'unavailable', message: 'busy' } } })
    }
    const source = isAttached(url) ? attached : double
    return json({ status: 200, body: source.read(url.searchParams.get('space_key')) })
  }

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input as string, 'http://valkama.test')
    if (url.pathname === '/api/security/bootstrap')
      return json({ status: 200, body: { session_token: 'x'.repeat(64) } })
    const body = init?.method === 'POST' ? (JSON.parse(init.body as string) as ScopedWrite) : null
    if (url.pathname === '/api/planning/participation') {
      if (body === null) return read(url)
      writes.push(body)
      const forDouble: Write = { ...body, space: body.space?.space_key ?? null }
      if (!options.hold) return json(double.write(forDouble))
      return new Promise<Response>((resolve) => {
        held.push({ release: (given) => resolve(json(given ?? double.write(forDouble))) })
      })
    }
    if (url.pathname === '/api/planning/space/settings' && body !== null) {
      launches.push(body)
      const record = { ...readModel.planning_space, workflow: readModel.workflow }
      return json(
        options.launch?.() ?? {
          status: 200,
          body: { ...record, launch_place: body.launch_place },
        },
      )
    }
    if (url.pathname === '/api/planning/space' && options.readSpace)
      return json(await options.readSpace(url.searchParams.get('space_key') ?? ''))
    if (url.pathname === '/api/planning/space')
      return json({ status: 200, body: isAttached(url) ? attachedSpace : spaceRead })
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { held, launches, writes, fetchMock }
}

const showTab = () => h(SettingsParticipation as Component)

export function mountTab(
  state: ParticipationDoubleState,
  space: PlanningSpaceRef | null = SPACE,
  options: ServeOptions & {
    locale?: 'en' | 'ru'
    provide?: Record<symbol, unknown>
    /** The spaces the app lists, whose labels a rule of all spaces is added from. */
    spaces?: Ref<readonly SpaceName[]>
  } = {},
) {
  const double = participationDouble(state)
  const served = serve(double, options)
  const i18n = createI18n({
    legacy: false,
    locale: options.locale ?? 'en',
    fallbackLocale: 'en',
    messages,
    pluralRules,
  })
  const { spaces } = options
  // The app provides its spaces above the page; the page's own props fall through the shell.
  const shell = defineComponent({
    setup() {
      if (spaces) provideSpaceNames(spaces)
      return showTab
    },
  }) as typeof SettingsParticipation
  const wrapper = mount(shell, {
    props: { space, primaryWriteScopeId: SPACE.data_scope_id },
    global: { plugins: [i18n], provide: options.provide ?? {} },
    attachTo: document.body,
  })
  return { double, wrapper, ...served }
}

/** A row of the tab by its key, and what stands chosen in it. */
export const row = (wrapper: VueWrapper, key: string) =>
  wrapper.get(`[data-participation-row="${key}"]`)
export const checked = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key)
    .findAll('[role="radio"][aria-checked="true"]')
    .map((radio) => radio.text())
export const radio = (wrapper: VueWrapper, key: string, name: string) => {
  const found = row(wrapper, key)
    .findAll('[role="radio"]')
    .find((candidate) => candidate.text() === name)
  if (found === undefined) throw new Error(`${key} has no «${name}»`)
  return found
}
/** Whether the row says the value is the space's own. */
export const owned = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key).find('[data-part="own-mark"]').exists()
export const giveBack = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key).get('button[aria-label^="Use shared"]')
export const apply = (wrapper: VueWrapper) =>
  row(wrapper, 'set').get('button[aria-describedby]').trigger('click')
