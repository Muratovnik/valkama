/**
 * A checklist step is free text an agent wrote, so it reads as the markdown it
 * is and a reference in it links as it does in a comment. The step used to be
 * one button with its text inside, which could hold no link at all: a
 * reference in a step was a word to copy by hand.
 */
import { defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'
import { provideCardWrite } from '@/widgets/work-item-inspector/utils/cardWrite.ts'

import { messages } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

/** The card read again after a write. */
const reread = () => Promise.resolve()

const STEP = '00000000-0000-4000-8000-000000000010'

function overview(writable: boolean, open = vi.fn(), writing = ref(false)) {
  const item = workItemFixture('Steps', 1)
  item.checklist = [
    {
      id: STEP,
      text: 'Merge after MAIN-12 lands, then run `npm test`',
      done: false,
      claimed_by: '',
      done_by: '',
      by_previous_holder: false,
    },
  ]
  const render = () => h(InspectorOverview, { item, reread, writable })
  // The card's own layer of reference links, as the inspector provides it.
  const Host = defineComponent({
    setup() {
      provideCardWrite(writing)
      provideReferenceLinks((reference, parent) =>
        reference.value === 'MAIN-12' ? { title: 'Open MAIN-12', open } : parent(reference),
      )
      return render
    },
  })
  return mount(Host, {
    attachTo: document.body,
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: {
        InspectorDescription: true,
        InspectorDiscussion: true,
        WorkItemOutcome: true,
      },
    },
  })
}

describe('a checklist step’s text', () => {
  it('is drawn as markdown, with its references linked, in the list and as the next step', () => {
    const open = vi.fn()
    const wrapper = overview(true, open)
    const text = wrapper.get('.step-row .step-text')
    expect(text.get('code').text()).toBe('npm test')
    const link = text.get('.rich-reference')
    expect(link.text()).toBe('MAIN-12')
    expect(wrapper.findAll('.next-step-text .rich-reference').map((ref) => ref.text())).toEqual([
      'MAIN-12',
    ])
    wrapper.unmount()
  })

  // That a press on the reference does not also tick the step is the
  // browser's label activation, which jsdom does not follow; the browser suite
  // holds it (production-card-head.spec.ts).
  it('labels the step’s box with its text, and a reference in it opens', async () => {
    const open = vi.fn()
    const wrapper = overview(true, open)
    const box = wrapper.get('[role="checkbox"]')
    const label = wrapper.get('.step-row label.step-text')
    // The text is the box's label: its name, and a second place to press it.
    expect(label.attributes('for')).toBe(box.attributes('id'))
    expect(box.attributes('id')).toMatch(/\S/u)
    expect(box.find('.step-text').exists()).toBe(false)

    await label.get('.rich-reference').trigger('click')
    expect(open).toHaveBeenCalledTimes(1)

    await box.trigger('click')
    expect(wrapper.findComponent(InspectorOverview).emitted('tick')?.at(-1)).toEqual([STEP, true])
    wrapper.unmount()
  })

  it('lands on the condition requested from review without ticking it', async () => {
    const wrapper = overview(true)
    const inspector = wrapper.getComponent(InspectorOverview)
    await inspector.vm.revealStep(STEP)
    expect(document.activeElement).toBe(wrapper.get('label.step-text').element)
    expect(wrapper.get('[role="checkbox"]').attributes('aria-checked')).toBe('false')
    expect(inspector.emitted('tick')).toBeUndefined()
    wrapper.unmount()
  })

  it('stands whole while the card writes, its box waiting, and offers no action to a reader', async () => {
    const writing = ref(false)
    const wrapper = overview(true, vi.fn(), writing)
    const actions = () => wrapper.findAll('button:not([role])').map((button) => button.text())
    const box = () => wrapper.get('[role="checkbox"]').attributes('disabled')
    const offered = actions()
    expect(offered).toContain('Add a condition')
    expect(box()).toBeUndefined()
    writing.value = true
    await nextTick()
    expect(actions()).toEqual(offered)
    expect(box()).toBeDefined()
    wrapper.unmount()
    const read = overview(false)
    expect(read.findAll('[role="checkbox"]')).toHaveLength(1)
    // Its heading still folds the list, which writes nothing.
    expect(read.findAll('button:not([role], [aria-expanded])')).toHaveLength(0)
    read.unmount()
  })

  it('names the discuss button by the step’s words, not its markdown', () => {
    const wrapper = overview(true)
    expect(wrapper.get('.step-discuss').attributes('aria-label')).toBe(
      'Discuss condition “Merge after MAIN-12 lands, then run npm test”',
    )
    wrapper.unmount()
  })
})
