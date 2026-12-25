import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import PlanningModuleSurface from '@/pages/planning/PlanningModuleSurface.vue'
import { inspectorView } from '@/pages/planning/utils/inspectorView.ts'

import { fetchWorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import {
  planningSpaceEntity,
  planningWorkItemEntity,
  planningWorkItemRef,
} from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { messages } from '@/shared/i18n/index.ts'

import { noticesSaid } from '../support/noticesSaid.ts'
import { residentView } from '../support/residentView.ts'

// The card asks for its chain on every open; this spec is about something else.
vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/planningStream.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningStream.ts')>()),
  subscribePlanning: vi.fn(() => vi.fn()),
}))

/**
 * Write ownership is one derivation, and this is the case that made it one.
 *
 * Two stores may each hold a space keyed `MAIN`, and their work items may carry
 * the same references. Neither the key nor the reference decides who may write:
 * only the data scope does, and only when it is the confirmed writable primary.
 * The Board era asked that question in three places and got three answers.
 */
const primary: PlanningSpaceRef = {
  data_scope_id: '123e4567-e89b-42d3-a456-426614174000',
  space_key: 'MAIN',
}
const attached: PlanningSpaceRef = {
  data_scope_id: '123e4567-e89b-42d3-a456-426614174001',
  space_key: 'MAIN',
}
/** The scope that opens a space: the page reads the space its address names. */
const inSpace = (space: PlanningSpaceRef) => ({ kind: 'space' as const, space_ref: space })
const scope = inSpace(primary)
const now = '2026-08-13T09:00:00Z'

const identity = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`

const TODO = {
  state_id: identity(900),
  key: 'todo',
  name: 'Todo',
  category: 'ready' as const,
  is_terminal: false,
}

/** One space's read model, the same whichever store answered for it. */
function readModel(space: PlanningSpaceRef) {
  return {
    interface_version: 'valkama-planning-read-model',
    planning_spaces: [],
    planning_space: {
      planning_space_id: identity(800),
      name: 'Main',
      key: space.space_key,
      provider_kind: 'local',
      launch_place: 'space',
      projects: [],
      default_project: null,
    },
    workflow: {
      workflow_id: identity(700),
      name: 'Default',
      initial_state_id: TODO.state_id,
      states: [{ ...TODO, position: 0 }],
      transitions: [],
    },
    work_items: [
      {
        work_item_id: identity(1),
        planning_space_id: identity(800),
        reference: 'MAIN-264',
        number: 264,
        title: `Work from ${space.data_scope_id}`,
        kind: 'task',
        state: TODO,
        priority: 'high',
        claim_ref: '',
        claim_state: null,
        parent_id: null,
        open: true,
        container_state: null,
        acceptance: null,
        started_at: null,
        waits_for: [],
        workable: true,
        withheld: [],
        lapsed_claim: null,
        labels: [],
        projects: [],
        source: '',
        checklist: [],
        revision: 1,
        created_at: now,
        updated_at: now,
        comment_count: 0,
        queue_order: 1,
      },
    ],
    links: [],
    stale_claims: [],
  }
}

/** Both spaces are listed, so the scope's space is what picks one. */
const context: PlatformContextReady = {
  primary: { data_scope_id: primary.data_scope_id, is_writable: true },
  spaces: [primary, attached].map((space) => ({
    ...space,
    name: 'Main',
    default_project: 'example-project',
    projects: [{ project_id: 'example-project', display_name: 'Example' }],
    other_space_projects: [],
  })),
  ui_prefs: null,
}

residentView(inspectorView)

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (input: string) =>
        new Response(JSON.stringify(readModel(primary)), {
          status: input.startsWith('/api/planning') ? 200 : 404,
          headers: { 'Content-Type': 'application/json' },
        }),
    ) as never,
  )
  // Restore the test environment after the shared afterEach hook has unmounted the page.
  return () => {
    vi.unstubAllGlobals()
  }
})

/** What the page mounted last said in the shell's corner. */
let corner: ReturnType<typeof noticesSaid>
async function render(
  primaryWriteScopeId: string | null,
  space: PlanningSpaceRef,
  state: Record<string, string> = { view: 'list' },
  shellContext: PlatformContextReady | null = context,
) {
  corner = noticesSaid()
  const i18n = createI18n({ legacy: false, locale: 'en', messages })
  // In the page, as the list hears a press at the document.
  const wrapper = mount(PlanningModuleSurface, {
    attachTo: document.body,
    props: {
      context: shellContext,
      primaryWriteScopeId,
      stateBytes: 2048,
      route: { module_id: 'planning' as const, scope: inSpace(space), state },
      scope: inSpace(space),
    },
    global: { plugins: [createPinia(), i18n], provide: corner.provide },
  })
  await flushPromises()
  return wrapper
}

const createButtons = (wrapper: Awaited<ReturnType<typeof render>>) =>
  wrapper.findAll('button').filter((button) => button.text().includes('New task'))

describe('planning write ownership', () => {
  it('offers Create only for the exact writable primary space, colliding keys and all', async () => {
    const wrapper = await render(primary.data_scope_id, primary)
    expect(wrapper.text()).toContain('MAIN-264')
    expect(createButtons(wrapper)).toHaveLength(1)
    expect(wrapper.findAll('[data-state="unavailable"]')).toHaveLength(0)
  })

  it('keeps an attached same-key space readable and read-only', async () => {
    const wrapper = await render(primary.data_scope_id, attached)
    expect(createButtons(wrapper)).toHaveLength(0)
    expect(wrapper.findAll('[data-state="unavailable"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('an attached store is open for reading only')
    // Read-only is not a lesser view: every view still reads the whole space.
    expect(wrapper.text()).toContain('MAIN-264')
  })

  it.each([
    { view: 'list', space: primary },
    { view: 'board', space: attached },
  ])('opens and closes the $view item only when the route changes', async ({ view, space }) => {
    const wrapper = await render(primary.data_scope_id, space, { view })
    const route = wrapper.props('route')
    const inspector = () => wrapper.findComponent({ name: 'WorkItemInspector' })
    const source = view === 'board' ? wrapper.get('[data-board-tile="MAIN-264"]') : wrapper
    await source
      .findAll('button')
      .find((button) => button.text().includes('MAIN-264'))
      ?.trigger('click')
    const requests = wrapper.emitted<[EntityRef]>('entity')
    expect(requests).toHaveLength(1)
    const entity = requests?.[0]?.[0]
    expect(planningWorkItemRef(entity)).toEqual({ space_ref: space, reference: 'MAIN-264' })
    expect(inspector().exists()).toBe(false)
    await wrapper.setProps({ route: { ...route, entity } })
    await flushPromises()
    expect(inspector().props('reference')).toBe('MAIN-264')
    expect(inspector().props('resourceRef')).toEqual(planningSpaceEntity(space))
    await wrapper.setProps({ route })
    await flushPromises()
    expect(inspector().exists()).toBe(false)
  })

  it('keeps a trail when a related item opens over the one it came from', async () => {
    const wrapper = await render(primary.data_scope_id, primary)
    const inspector = () => wrapper.findComponent({ name: 'WorkItemInspector' })

    // The shell owns the route, so the test plays the shell: whatever entity the
    // surface asks for comes back as the route it is rendered with.
    async function follow() {
      const emitted = wrapper.emitted<[EntityRef]>('entity') ?? []
      const entity = emitted.at(-1)?.[0]
      await wrapper.setProps({
        route: {
          module_id: 'planning' as const,
          scope,
          entity,
          state: { view: 'list' },
        },
      })
      await flushPromises()
    }

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('MAIN-264'))
      ?.trigger('click')
    await follow()
    expect(inspector().props('reference')).toBe('MAIN-264')
    expect(inspector().props('resourceRef')).toEqual(planningSpaceEntity(primary))
    expect(inspector().props('canGoBack')).toBe(false)
    const firstInspector = inspector().vm

    // A related item, opened from inside the inspector, stacks on the first one.
    // The card says where it was left, and the page keeps that with the step.
    const left = {
      chain: null,
      opened: 'MAIN-265',
      reference: 'MAIN-264',
      scroll: 640,
      section: 'overview',
    }
    inspector().vm.$emit('open', 'MAIN-265', left)
    await follow()
    expect(inspector().props('reference')).toBe('MAIN-265')
    expect(inspector().props('canGoBack')).toBe(true)
    expect(inspector().props('returnTo')).toBeNull()
    expect(inspector().vm === firstInspector, 'the related card has its own inspector').toBe(false)

    // Back reopens the first card with where it was left, and only that card.
    inspector().vm.$emit('back')
    await follow()
    expect(inspector().props('reference')).toBe('MAIN-264')
    expect(inspector().props('canGoBack')).toBe(false)
    expect(inspector().props('returnTo')).toEqual(left)
  })

  it('resets the inspector for an equally named item in another planning space', async () => {
    const wrapper = await render(primary.data_scope_id, primary)

    await wrapper.setProps({
      route: {
        module_id: 'planning' as const,
        scope,
        entity: planningWorkItemEntity({ space_ref: primary, reference: 'MAIN-264' }),
        state: { view: 'list' },
      },
    })
    await flushPromises()
    const firstInspector = wrapper.findComponent({ name: 'WorkItemInspector' }).vm

    // The same reference in the other space is reached by moving to that space.
    await wrapper.setProps({
      route: {
        module_id: 'planning' as const,
        scope: inSpace(attached),
        entity: planningWorkItemEntity({ space_ref: attached, reference: 'MAIN-264' }),
        state: { view: 'list' },
      },
      scope: inSpace(attached),
    })
    await flushPromises()

    const secondInspector = wrapper.findComponent({ name: 'WorkItemInspector' })
    expect(secondInspector.vm === firstInspector, 'each space owns its inspector').toBe(false)
    expect(secondInspector.props('resourceRef')).toEqual(planningSpaceEntity(attached))
  })

  it('closes and discards the composer when the bound planning space changes', async () => {
    const wrapper = await render(primary.data_scope_id, primary)
    await createButtons(wrapper)[0]?.trigger('click')

    const composer = wrapper.findComponent({ name: 'WorkItemComposer' })
    expect(composer.props('open')).toBe(true)
    const title = document.body.querySelector<HTMLInputElement>('.composer input')
    expect(title).not.toBeNull()
    if (title) {
      title.value = 'Draft for the first space'
      title.dispatchEvent(new Event('input'))
      await flushPromises()
    }

    await wrapper.setProps({
      route: { module_id: 'planning' as const, scope: inSpace(attached), state: { view: 'list' } },
      scope: inSpace(attached),
    })
    await flushPromises()

    expect(wrapper.findComponent({ name: 'WorkItemComposer' }).props('open')).toBe(false)
    expect(document.body.textContent).not.toContain('Draft for the first space')
  })

  it('fails closed while primary ownership is unavailable', async () => {
    const wrapper = await render(null, primary)
    expect(createButtons(wrapper)).toHaveLength(0)
    expect(wrapper.findAll('[data-state="unavailable"]')).toHaveLength(1)
  })

  it.each([
    { owner: primary.data_scope_id, space: attached },
    { owner: null, space: primary },
  ])('refuses a move without write ownership ($owner)', async ({ owner, space }) => {
    const wrapper = await render(owner, space)
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockClear()

    wrapper
      .findComponent({ name: 'PlanningWorkspace' })
      .vm.$emit('place', { reference: 'MAIN-264', state: 'dev' })
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(corner.said).toEqual([
      expect.objectContaining({ kind: 'refused', message: expect.stringContaining('primary') }),
    ])
  })

  // The chain endpoint reads the primary store alone, like the card's chain.
  it('refuses a chain an attached space names in the card’s words, asking nothing', async () => {
    const read = vi.mocked(fetchWorkItemChain)
    read.mockClear()
    const wrapper = await render(primary.data_scope_id, attached, {
      view: 'list',
      chain: 'MAIN-264',
    })
    expect(read).not.toHaveBeenCalled()
    expect(wrapper.emitted('notice')).toContainEqual([
      'The chain is available only for work items of the primary store.',
    ])
    // The keys are dropped, so the address says the whole space too.
    expect(wrapper.emitted('state')).toContainEqual([{ view: 'list' }])
  })

  it('reads a chain the primary space names', async () => {
    const read = vi.mocked(fetchWorkItemChain)
    read.mockClear()
    await render(primary.data_scope_id, primary, { view: 'list', chain: 'MAIN-264' })
    expect(read).toHaveBeenCalledWith('MAIN-264', 'chain', expect.any(AbortSignal))
  })

  // The address names the space at once; which store is the primary comes with the context.
  it('waits for the context before it reads or refuses a chain the address names', async () => {
    const read = vi.mocked(fetchWorkItemChain)
    read.mockClear()
    const wrapper = await render(null, primary, { view: 'list', chain: 'MAIN-264' }, null)
    expect(read).not.toHaveBeenCalled()
    await wrapper.setProps({ context, primaryWriteScopeId: primary.data_scope_id })
    await flushPromises()
    expect(read).toHaveBeenCalledWith('MAIN-264', 'chain', expect.any(AbortSignal))
    expect(wrapper.emitted('notice')).not.toContainEqual([
      'The chain is available only for work items of the primary store.',
    ])
  })
})
