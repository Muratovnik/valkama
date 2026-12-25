/**
 * Each graph on the page binds to its own flow, by the id its view gives it, with the real Vue
 * Flow store: the component tests that stand a double in for `useVueFlow` answer every caller
 * alike and cannot tell one graph's camera from another's.
 */
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useVueFlow } from '@vue-flow/core'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import GraphControls from '@/widgets/work-item-graph/components/GraphControls.vue'
import GraphField from '@/widgets/work-item-graph/components/GraphField.vue'
import { provideGraphLiveScale } from '@/widgets/work-item-graph/composables/useGraphLiveScale.ts'

import { messages } from '@/shared/i18n/index.ts'

/** A graph as its view builds one: the store is asked for by id above the field that draws it. */
const Pane = defineComponent({
  props: { flowId: { type: String, required: true }, minZoom: { type: Number, required: true } },
  setup(props) {
    provideGraphLiveScale(props.flowId)
    return () =>
      h('section', { 'data-pane': props.flowId }, [
        h(GraphField, {
          flowId: props.flowId,
          minZoom: props.minZoom,
          edges: [],
          nodes: [],
          settled: true,
        }),
        h(GraphControls, { flowId: props.flowId, keyed: false, partial: false, overview: false }),
      ])
  },
})

afterEach(() => vi.restoreAllMocks())

describe('two graphs on one page', () => {
  it('each read and limit their own camera, also once their tab is shown again', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => null)
    const shown = ref(true)
    const page = mount(
      () => [
        h(KeepAlive, null, () =>
          shown.value ? h(Pane, { flowId: 'left', minZoom: 1 }) : h('p', 'a task'),
        ),
        h(Pane, { flowId: 'right', minZoom: 0.5 }),
      ],
      {
        global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
      },
    )
    await nextTick()
    /** Whether each graph's camera stands at the farthest its own field goes. */
    const atLimit = () =>
      Object.fromEntries(
        page.findAll<HTMLElement>('[data-pane]').map((pane) => [
          pane.element.dataset.pane,
          pane
            .findAll('button')
            .find((button) => button.text().includes(messages.en.graph.zoomOut))
            ?.attributes('aria-disabled') === 'true',
        ]),
      )
    expect(atLimit()).toEqual({ left: true, right: false })

    shown.value = false
    await nextTick()
    expect(atLimit()).toEqual({ right: false })
    shown.value = true
    await nextTick()
    expect(atLimit()).toEqual({ left: true, right: false })

    // The right camera comes to its own limit, and the left field's limit moves away from it.
    useVueFlow('right').viewport.value.zoom = 0.5
    useVueFlow('left').setMinZoom(0.5)
    await nextTick()
    expect(atLimit()).toEqual({ left: false, right: true })
    expect(warned.mock.calls.flat().join('\n')).not.toContain('options parameter')
  })
})
