import { createPinia } from 'pinia'
import { defineComponent, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { useInspectorSections } from '@/widgets/work-item-inspector/utils/useInspectorSections.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

vi.mock('@/widgets/work-item-inspector/utils/memorySource.ts', () => ({
  provideMemorySource: () => {},
}))

/**
 * What an item took and which agents worked on it can be read after its tabs are drawn. A tab
 * they add never takes the place of one a reader may already be reaching for.
 */
it('keeps every tab where it was drawn when agents and usage are read later', async () => {
  const agents = ref<number | null>(null)
  const usage = ref(false)
  const wrapper = mount(
    defineComponent({
      setup() {
        const { sections } = useInspectorSections({
          agents: () => agents.value,
          hasUsage: () => usage.value,
          projectId: () => 'sample',
          scrollToStart: () => {},
          writable: () => true,
        })
        return { sections }
      },
      render() {
        return null
      },
    }),
    { global: { plugins: [createPinia(), createAppI18n('en')] } },
  )
  const shown = () => wrapper.vm.sections.map((section) => section.value)
  const first = shown()
  expect(first).toHaveLength(4)

  usage.value = true
  await nextTick()
  const measured = shown()
  expect(measured).toHaveLength(5)
  expect(measured.slice(0, first.length)).toEqual(first)

  agents.value = 3
  await nextTick()
  const named = shown()
  expect(named).toHaveLength(6)
  expect(named.slice(0, measured.length)).toEqual(measured)
  wrapper.unmount()
})
