import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import VolumesOutside from '@/pages/volumes/components/VolumesOutside.vue'

import { validateVolumesAnswer } from '@/shared/api/volumesApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'

it('keeps a literal dash and the row without a label distinct when their order changes', async () => {
  const byLabel = [
    { label: '-', tasks: 1 },
    { label: null, tasks: 2 },
  ]
  const outside = () => validateVolumesAnswer(volumesAnswer({ outside: { byLabel } })).outside
  const view = mount(VolumesOutside, {
    props: { outside: outside(), selectedLabels: [] },
    global: { plugins: [i18n] },
  })
  try {
    const rows = () => view.findAll('tr[data-row="-"]').map((row) => row.element)
    const [dash, missing] = rows()
    expect(dash).toBeDefined()
    expect(missing).toBeDefined()
    byLabel.reverse()
    await view.setProps({ outside: outside() })
    expect(rows()[0]).toBe(missing)
    expect(rows()[1]).toBe(dash)
  } finally {
    view.unmount()
  }
})
