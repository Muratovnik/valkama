/** A moment is written one way wherever it stands: its day, its time, and the year of another year. */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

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
// Read as the file loads: the first read of the whole source in a fresh worktree takes longer than
// a test may.
const SRC = path.resolve(process.cwd(), 'src')
const SOURCE = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(?:ts|vue)$/u.test(file))
  .map((file) => ({ file, text: readFileSync(path.join(SRC, file), 'utf8') }))
const said = (value: string | null | undefined, locale: 'en' | 'ru' = 'en') =>
  mount(Moment, { props: { value }, global: { plugins: [createAppI18n(locale)] } }).text()

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 9), toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

it.each([
  ['en', '[Dec 24, 05:17]', '[Dec 31, 2025, 23:59]'],
  ['ru', '[24 дек., 05:17]', '[31 дек. 2025 г., 23:59]'],
] as const)('says the year only of another year (%s)', (locale, now, before) => {
  expect(said(new Date(2026, 11, 24, 5, 17).toISOString(), locale)).toBe(now)
  expect(said(new Date(2025, 11, 31, 23, 59).toISOString(), locale)).toBe(before)
})

it('keeps one clock, of 24 hours, wherever a time is written', () => {
  // Analytics wrote «10:03» and a card «02:16 AM»: a place that shapes a time by itself took the
  // clock of the language.
  const shaped = SOURCE.flatMap(({ file, text }) =>
    [...text.matchAll(/\{[^{}]*\bhour: '(?:2-digit|numeric)'[^{}]*\}/gu)].map(([options]) => ({
      file,
      options,
    })),
  )
  expect(shaped.length).toBeGreaterThan(3)
  expect(shaped.filter(({ options }) => !options.includes("hourCycle: 'h23'"))).toEqual([])
})

it('says a value that is no moment as it came, and none by nothing', () => {
  expect(said('soon')).toBe('[soon]')
  expect([said(null), said(undefined), said('')]).toEqual(['[]', '[]', '[]'])
})
