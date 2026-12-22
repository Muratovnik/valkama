import { defineComponent, h, shallowRef } from 'vue'
import type { FunctionalComponent, ShallowRef } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { messages } from '@/shared/i18n/index.ts'
import { lazyView } from '@/shared/ui/lazyView.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'
import { provideContentReplaced } from '@/shared/ui/useOverlayFocus.ts'

const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

/**
 * A stand-in for the downloaded view: it shows the prop it was handed, calls back, and
 * exposes what it shows to a host holding a ref on it.
 */
const Downloaded = defineComponent({
  props: { label: { type: String, required: true } },
  emits: ['pick'],
  setup(props, { emit, expose, slots }) {
    expose({ shown: () => props.label })
    return () =>
      h('button', { class: 'downloaded', onClick: () => emit('pick', props.label) }, [
        props.label,
        slots.default?.(),
      ])
  },
})

/**
 * A frame a view brings around its own waits: it shows the view's prop and answers its
 * listener. A function, as a frame may be.
 */
const Frame: FunctionalComponent<{ label: string }, { pick: (from: string) => void }> = (
  props,
  { emit, slots },
) =>
  h('section', { class: 'frame' }, [
    h('button', { class: 'frame-close', onClick: () => emit('pick', 'frame') }, props.label),
    slots.default?.(),
  ])
Frame.props = ['label']
Frame.emits = ['pick']

/** A loader the test settles by hand, counting how often the network was asked. */
function controlledLoader() {
  const calls: { reject: (error: Error) => void; resolve: () => void }[] = []
  const loader = vi.fn(
    () =>
      new Promise<{ default: typeof Downloaded }>((resolve, reject) => {
        calls.push({ resolve: () => resolve({ default: Downloaded }), reject })
      }),
  )
  return { calls, loader }
}

type Exposed = Partial<{ shown: () => string }>

/** A host holding a template ref on the view it draws, as the Planning surface does. */
function mountHost(component: object, target: ShallowRef<Exposed | null>) {
  return mount(
    { render: () => h(component, { label: 'Graph', ref: target }) },
    { global: { plugins: [i18n] } },
  )
}

function mountView(component: object, onPick = vi.fn()) {
  return mount(component, {
    global: { plugins: [i18n] },
    props: { label: 'Graph', onPick },
    slots: { default: () => ' slot' },
  })
}

/**
 * A surface holding the view, as a drawer does: it hears that its content was replaced
 * under the focus, and holds a control of its own beside the view.
 */
function mountInSurface(component: object, contentReplaced: () => void) {
  const render = () => [
    h('button', { class: 'outside' }, 'Outside'),
    h(component, { label: 'Graph' }),
  ]
  return mount(
    {
      setup() {
        provideContentReplaced(contentReplaced)
        return render
      },
    },
    { attachTo: document.body, global: { plugins: [i18n] } },
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a lazy view downloads on demand without blanking or flickering', () => {
  it('shows nothing during a fast download, then the view with its props, slots and listeners', async () => {
    const { calls, loader } = controlledLoader()
    const view = lazyView(loader)
    const onPick = vi.fn()
    const wrapper = mountView(view.component, onPick)

    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
    calls[0]?.resolve()
    await flushPromises()
    vi.advanceTimersByTime(LOADING_DELAY_MS)
    await flushPromises()

    expect(view.ready.value).toBe(true)
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    expect(wrapper.get('.downloaded').text()).toBe('Graph slot')
    await wrapper.get('.downloaded').trigger('click')
    expect(onPick).toHaveBeenCalledWith('Graph')
  })

  it('announces a download that outlasts the delay with the shared loading panel', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)

    vi.advanceTimersByTime(LOADING_DELAY_MS - 1)
    await flushPromises()
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')

    // Shown, it stays long enough to be read, however soon the download lands after it.
    calls[0]?.resolve()
    await flushPromises()
    vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS - 1)
    await flushPromises()
    expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')
    expect(wrapper.find('.downloaded').exists()).toBe(false)
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    expect(wrapper.find('.downloaded').exists()).toBe(true)
  })

  it('a download that lands well after the panel appeared shows the view at once', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)
    vi.advanceTimersByTime(LOADING_DELAY_MS + LOADING_MIN_SHOWN_MS)
    await flushPromises()
    expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')
    calls[0]?.resolve()
    await flushPromises()
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    expect(wrapper.find('.downloaded').exists()).toBe(true)
  })

  // The delay counts from the download, not from the mount: a view drawn once its download
  // has run that long, as the graph is after the workspace held its stage, says so at once.
  it('a view drawn after its download has run for the delay says at once that it is loading', async () => {
    const { calls, loader } = controlledLoader()
    const late = lazyView(loader)
    late.prefetch()
    vi.advanceTimersByTime(LOADING_DELAY_MS)
    const wrapper = mountView(late.component)
    expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')
    calls[0]?.resolve()
    await flushPromises()
    vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS)
    await flushPromises()
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)

    // Drawn part way through, it waits only what is left of the delay.
    const second = controlledLoader()
    const early = lazyView(second.loader)
    early.prefetch()
    vi.advanceTimersByTime(LOADING_DELAY_MS - 50)
    const partway = mountView(early.component)
    expect(partway.find('[aria-busy="true"]').exists()).toBe(false)
    vi.advanceTimersByTime(49)
    await flushPromises()
    expect(partway.find('[aria-busy="true"]').exists()).toBe(false)
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(partway.get('[aria-busy="true"]').text()).toContain('Loading')
  })

  it('reports a failed download with Retry, and Retry asks the network again', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)

    calls[0]?.reject(new Error('Failed to fetch dynamically imported module'))
    await flushPromises()
    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toContain('Could not load this view')
    expect(alert.text()).toContain('This part of the interface did not download.')
    // A late timer from the failed attempt must not turn the failure back into a wait.
    vi.advanceTimersByTime(LOADING_DELAY_MS * 2)
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)

    await alert.get('button').trigger('click')
    expect(loader).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    calls[1]?.resolve()
    await flushPromises()
    expect(wrapper.get('.downloaded').text()).toBe('Graph slot')
  })

  // A view first opened while the server was away stayed failed after everything round it was
  // back, until the reader pressed Retry.
  it('shows the view by itself once the network answers, with its failure standing until then', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)
    calls[0]?.reject(new Error('Failed to fetch dynamically imported module'))
    await flushPromises()

    // Still away: the attempt changes nothing on screen, and another follows.
    await vi.runOnlyPendingTimersAsync()
    expect(loader).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"] button').exists()).toBe(true)
    calls[1]?.reject(new Error('Failed to fetch dynamically imported module'))
    await flushPromises()
    expect(wrapper.find('[role="alert"] button').exists()).toBe(true)

    await vi.runOnlyPendingTimersAsync()
    expect(loader).toHaveBeenCalledTimes(3)
    calls[2]?.resolve()
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.downloaded').text()).toBe('Graph slot')
    // Here, it is asked for no more.
    await vi.advanceTimersByTimeAsync(120_000)
    expect(loader).toHaveBeenCalledTimes(3)
  })

  it('asks again as soon as the network is back, and not once the view has gone', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)
    calls[0]?.reject(new Error('offline'))
    await flushPromises()
    window.dispatchEvent(new Event('online'))
    expect(loader).toHaveBeenCalledTimes(2)
    calls[1]?.reject(new Error('offline'))
    await flushPromises()

    wrapper.unmount()
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  // A failure was drawn with the information glyph every other status borrows; the
  // card now carries the danger tone and the danger mark, and no glyph of its own.
  it('draws a failed download as a failure, not as information', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader).component)

    calls[0]?.reject(new Error('Failed to fetch dynamically imported module'))
    await flushPromises()
    const alert = wrapper.get('[role="alert"]')
    expect(alert.attributes('data-tone')).toBe('danger')
    expect(alert.find('svg').exists()).toBe(false)
  })

  it('shares one download between a prefetch and the mount that follows it', async () => {
    const { calls, loader } = controlledLoader()
    const view = lazyView(loader)

    view.prefetch()
    view.prefetch()
    const wrapper = mountView(view.component)
    expect(loader).toHaveBeenCalledTimes(1)
    calls[0]?.resolve()
    await flushPromises()
    expect(wrapper.find('.downloaded').exists()).toBe(true)

    // Once resident, a new mount draws the view at once without asking again.
    const second = mountView(view.component)
    expect(second.find('.downloaded').exists()).toBe(true)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('forgets a failed prefetch, so the view that mounts later downloads afresh', async () => {
    const { calls, loader } = controlledLoader()
    const view = lazyView(loader)

    view.prefetch()
    calls[0]?.reject(new Error('offline'))
    await flushPromises()
    const wrapper = mountView(view.component)
    expect(loader).toHaveBeenCalledTimes(2)
    calls[1]?.resolve()
    await flushPromises()
    expect(wrapper.find('.downloaded').exists()).toBe(true)
  })

  it('downloads an idle prefetch only once the page is idle, and only once', async () => {
    const { calls, loader } = controlledLoader()
    const view = lazyView(loader)

    view.prefetchWhenIdle()
    expect(loader).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(loader).toHaveBeenCalledTimes(1)
    calls[0]?.resolve()
    await flushPromises()
    view.prefetchWhenIdle()
    vi.runAllTimers()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  // A host that asks the view it draws something — the card about its drafts — holds a
  // ref on the boundary, so the ref has to reach the downloaded view's own members.
  it('a template ref reaches what the downloaded view exposes, and nothing before', async () => {
    const { calls, loader } = controlledLoader()
    const target = shallowRef<Exposed | null>(null)
    mountHost(lazyView(loader).component, target)

    expect(target.value).not.toBeNull()
    expect(target.value?.shown).toBeUndefined()
    expect('shown' in (target.value ?? {})).toBe(false)
    calls[0]?.resolve()
    await flushPromises()
    expect('shown' in (target.value ?? {})).toBe(true)
    expect(target.value?.shown?.()).toBe('Graph')
  })

  // The card brings its own frame and waits inside it; its download has to wait there too,
  // or the wait stands a frame's inset outside the column and jumps when the card arrives.
  it('draws the frame a view brings from the start of its download, with its wait inside it', async () => {
    const { calls, loader } = controlledLoader()
    const onPick = vi.fn()
    const wrapper = mountView(lazyView(loader, { frame: Frame }).component, onPick)

    // At once, with what the view is given and answering its listeners; the view's own
    // slot is the view's.
    expect(wrapper.get('.frame').text()).toBe('Graph')
    await wrapper.get('.frame-close').trigger('click')
    expect(onPick).toHaveBeenCalledWith('frame')
    vi.advanceTimersByTime(LOADING_DELAY_MS)
    await flushPromises()
    expect(wrapper.get('.frame [aria-busy="true"]').text()).toContain('Loading')

    calls[0]?.resolve()
    await flushPromises()
    vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS)
    await flushPromises()
    expect(wrapper.find('.frame').exists()).toBe(false)
    expect(wrapper.get('.downloaded').text()).toBe('Graph slot')
  })

  it('reports a failed download inside the frame, and Retry there downloads it again', async () => {
    const { calls, loader } = controlledLoader()
    const wrapper = mountView(lazyView(loader, { frame: Frame }).component)

    calls[0]?.reject(new Error('Failed to fetch dynamically imported module'))
    await flushPromises()
    const alert = wrapper.get('.frame [role="alert"]')
    expect(alert.text()).toContain('Could not load this view')

    await alert.get('button').trigger('click')
    expect(loader).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('.frame').exists()).toBe(true)
    calls[1]?.resolve()
    await flushPromises()
    expect(wrapper.find('.frame').exists()).toBe(false)
    expect(wrapper.get('.downloaded').text()).toBe('Graph slot')
  })

  // The view arrives with new elements: focus held in the frame went with it, and the
  // surface that put focus there on the open has to put it in again.
  it('tells the surface it holds that focus went with the frame the view replaced', async () => {
    const { calls, loader } = controlledLoader()
    const contentReplaced = vi.fn()
    const wrapper = mountInSurface(lazyView(loader, { frame: Frame }).component, contentReplaced)
    ;(wrapper.get('.frame-close').element as HTMLElement).focus()

    calls[0]?.resolve()
    await flushPromises()
    expect(wrapper.find('.frame').exists()).toBe(false)
    expect(wrapper.find('.downloaded').exists()).toBe(true)
    expect(contentReplaced).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('leaves focus alone when the frame did not hold it', async () => {
    const { calls, loader } = controlledLoader()
    const contentReplaced = vi.fn()
    const wrapper = mountInSurface(lazyView(loader, { frame: Frame }).component, contentReplaced)
    const outside = wrapper.get('.outside').element as HTMLElement
    outside.focus()

    calls[0]?.resolve()
    await flushPromises()
    expect(wrapper.find('.downloaded').exists()).toBe(true)
    expect(contentReplaced).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(outside)
    wrapper.unmount()
  })
})
