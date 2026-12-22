import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorNeighbours from '@/widgets/work-item-inspector/components/InspectorNeighbours.vue'
import { restoreListFocus, visitNeighbours } from '@/widgets/work-item-views/utils/listVisit.ts'

import { messages } from '@/shared/i18n/index.ts'

import { present } from '../support/present.ts'

const refs = ['QA-1', 'QA-2', 'QA-3']
describe('return from a list visit', () => {
  it('keeps the selection order across rereads and excludes vanished or new matches', async () => {
    const place = present(visitNeighbours(refs, ['QA-3', 'QA-2', 'QA-4'], 'QA-2'), 'selected visit')
    expect(place).toEqual({ previous: null, next: 'QA-3', position: 1, total: 2, changed: true })
    const controls = mount(InspectorNeighbours, {
      props: { place },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    })
    expect(controls.text()).toContain('1 of 2')
    const buttons = controls.findAll('button')
    expect(present(buttons[0], 'visit control 1').element.disabled).toBe(true)
    await present(buttons[1], 'visit control 2').trigger('click')
    expect(controls.emitted('open')).toEqual([['QA-3']])
    expect(visitNeighbours(refs, ['QA-1', 'QA-3'], 'QA-2')?.next).toBe('QA-3')
    expect(visitNeighbours(refs, refs, 'OTHER-1')).toBeNull()
    controls.unmount()
  })
  it('restores focus on a replacement DOM row and uses the next survivor when it has gone', async () => {
    const box = document.createElement('div')
    document.body.append(box)
    const visit = { reference: 'QA-2', references: refs, scroll: { top: 88, left: 5 } }
    const reveal = (reference: string) => {
      const node = document.createElement('button')
      node.className = 'list-open'
      node.dataset.reference = reference
      box.replaceChildren(node)
    }
    await restoreListFocus(box, visit, { visible: refs, tree: false }, reveal)
    expect(document.activeElement).toBe(box.firstElementChild)
    expect((box.firstElementChild as HTMLElement).dataset.reference).toBe('QA-2')
    expect(box.scrollTop).toBe(88)
    await restoreListFocus(box, visit, { visible: ['QA-1', 'QA-3'], tree: false }, reveal)
    expect((document.activeElement as HTMLElement).dataset.reference).toBe('QA-3')
    box.remove()
  })
})
