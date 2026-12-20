import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { emptyDraft } from '@/features/space-window/spaceDraft.ts'
import SpaceProjects from '@/features/space-window/SpaceProjects.vue'

import { i18n } from '@/shared/i18n/index.ts'

it('associates each project label with its own radio and path for overlapping names', () => {
  const ids = ['purpose', 'kit', 'kit-root']
  const projects = ids.map((id) => ({
    display_name: id,
    fresh: false,
    project_id: id,
    root: `D:/code/${id}`,
  }))
  const view = mount(SpaceProjects, {
    attachTo: document.body,
    props: {
      modelValue: { ...emptyDraft(), projects, default: 'kit' },
      disabled: false,
      choices: [],
      takenIds: ids,
    },
    global: { plugins: [i18n] },
  })
  try {
    for (const id of ids) {
      const row = view.get(`[data-project="${id}"]`)
      const radio = row.get('[data-part="default"]')
      expect(row.get<HTMLLabelElement>('label').element.control).toBe(radio.element)
      expect(document.querySelector(`#${radio.attributes('aria-describedby')}`)).toBe(
        row.get('[data-part="root"]').element,
      )
    }
  } finally {
    view.unmount()
  }
})

it('offers search and folder creation through one reversible action', async () => {
  const view = mount(SpaceProjects, {
    attachTo: document.body,
    props: { modelValue: emptyDraft(), disabled: false, choices: [], takenIds: [] },
    global: { plugins: [i18n] },
  })
  try {
    const toggle = view.get('[data-part="add-project"]')
    const search = '[role="combobox"]'
    const folder = '[data-part="from-folder"]'
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(view.find(search).exists()).toBe(false)
    expect(view.find(folder).exists()).toBe(false)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(view.get(search).element)
    expect(view.get(folder).isVisible()).toBe(true)
    await toggle.trigger('click')
    expect(view.find(search).exists()).toBe(false)
    expect(view.emitted('update:modelValue')).toBeUndefined()
  } finally {
    view.unmount()
  }
})
