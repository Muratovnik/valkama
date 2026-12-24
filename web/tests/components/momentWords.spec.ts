/** A moment is written one way wherever it stands: its day, its time, and the year of another year. */
import { defineComponent } from 'vue'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'

const Moment = defineComponent({
  props: { value: { type: null, required: true } },
  setup(props) {
    const moment = useMoment()
    return () => `[${moment(props.value as string | null | undefined)}]`
  },
})
const said = (value: string | null | undefined, locale: 'en' | 'ru' = 'en') =>
  mount(Moment, { props: { value }, global: { plugins: [createAppI18n(locale)] } }).text()

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 9), toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

it.each([
  ['en', '[Dec 24, 05:17 AM]', '[Dec 31, 2025, 11:59 PM]'],
  ['ru', '[24 дек., 05:17]', '[31 дек. 2025 г., 23:59]'],
] as const)('says the year only of another year (%s)', (locale, now, before) => {
  expect(said(new Date(2026, 11, 24, 5, 17).toISOString(), locale)).toBe(now)
  expect(said(new Date(2025, 11, 31, 23, 59).toISOString(), locale)).toBe(before)
})

it('says a value that is no moment as it came, and none by nothing', () => {
  expect(said('soon')).toBe('[soon]')
  expect([said(null), said(undefined), said('')]).toEqual(['[]', '[]', '[]'])
})
