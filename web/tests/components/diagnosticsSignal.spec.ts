/**
 * The rail's word of diagnostics: a remark nobody has looked at is said, one that was is not,
 * and a report nobody opened is asked for rarely, by one window in sight.
 */
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useDiagnosticsSignal } from '@/widgets/app-nav/composables/useDiagnosticsSignal.ts'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import type { DoctorReport, DoctorStatus } from '@/shared/api/doctorApi.ts'
import { i18n } from '@/shared/i18n/index.ts'
import { useDiagnosticsStore } from '@/shared/stores/diagnosticsStore.ts'

import { report as healthy, mountHealth } from '../support/installationHealth.ts'

vi.mock('@/shared/api/doctorApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/doctorApi.ts')>()),
  fetchDoctorReport: vi.fn(),
}))

const HOUR = 60 * 60_000

/** A report of the checks named, each with its answer, made `at` minutes into the test. */
function report(checks: Record<string, DoctorStatus>, at = 0, figure = 1): DoctorReport {
  const data = structuredClone(healthy)
  const [passed] = data.levels[0].checks
  data.checked_at = new Date(Date.parse('2026-08-24T08:30:00Z') + at * 60_000).toISOString()
  data.levels[0].checks = Object.entries(checks).map(([id, status]) => ({
    ...passed,
    id,
    status,
    presentation: { code: `${id}-code`, parameters: { count: figure } },
  }))
  return data
}

function freshStore() {
  setActivePinia(createPinia())
  return useDiagnosticsStore()
}

let request: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(fetchDoctorReport).mockReset()
  localStorage.clear()
  request = vi.fn((_name: string, _options: object, run: (lock: object | null) => unknown) =>
    Promise.resolve(run({})),
  )
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
})
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, 'locks')
})

it('counts what needs attention until it is looked at, and only a different remark after', () => {
  const store = freshStore()
  store.record(
    report({ prices: 'warn', schema: 'fail', drivers: 'unknown', hooks: 'ok', poll: 'off' }),
  )
  expect(store.unseen).toBe(3)

  store.look(report({ prices: 'warn', schema: 'fail', drivers: 'unknown' }))
  expect(store.unseen).toBe(0)

  // The same remarks with other figures say nothing new.
  store.record(report({ prices: 'warn', schema: 'fail', drivers: 'unknown' }, 1, 7))
  expect(store.unseen).toBe(0)

  store.record(report({ prices: 'warn', schema: 'fail', registry: 'warn' }, 2))
  expect(store.unseen).toBe(1)
})

it('says a remark again once it went away and came back, or got worse', () => {
  const store = freshStore()
  store.record(report({ prices: 'warn' }))
  store.look(report({ prices: 'warn' }))
  store.record(report({ prices: 'ok' }, 1))
  store.record(report({ prices: 'warn' }, 2))
  expect(store.unseen).toBe(1)
  store.look(report({ prices: 'warn' }))
  store.record(report({ prices: 'fail' }, 3))
  expect(store.unseen).toBe(1)
})

it('keeps what was looked at for the next visit and drops a record it cannot read', () => {
  const first = freshStore()
  first.record(report({ prices: 'warn', schema: 'fail' }))
  first.look(report({ prices: 'warn' }))
  expect(freshStore().unseen).toBe(1)
  localStorage.setItem('valkama-diagnostics', '{"remarks":7,"seen":')
  expect(freshStore().unseen).toBe(0)
})

it('does not let a slow answer replace a newer report', () => {
  const store = freshStore()
  store.record(report({ prices: 'ok' }, 5))
  store.record(report({ prices: 'warn' }, 1))
  expect(store.unseen).toBe(0)
})

/** The rail's part of the page, with the words it says. */
function mountSignal() {
  return mount(
    defineComponent(() => {
      const signal = useDiagnosticsSignal()
      return () => h('p', signal.value)
    }),
    { global: { plugins: [createPinia(), i18n] } },
  )
}

it('asks a minute after the page opened, then not before six hours, and says what is new', async () => {
  i18n.global.locale.value = 'en'
  vi.mocked(fetchDoctorReport).mockImplementation(() => Promise.resolve(report({ prices: 'warn' })))
  const rail = mountSignal()
  expect(fetchDoctorReport).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
  expect(rail.text()).toBe('New remarks in diagnostics: 1')
  await vi.advanceTimersByTimeAsync(6 * HOUR - 60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(2)
  rail.unmount()
})

it('asks nothing from a hidden page or while another window asks, and waits after a failure', async () => {
  vi.mocked(fetchDoctorReport).mockRejectedValue(new Error('restarting'))
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const rail = mountSignal()
  await vi.advanceTimersByTimeAsync(HOUR)
  expect(fetchDoctorReport).not.toHaveBeenCalled()

  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  request.mockImplementationOnce((_name, _options, run) => Promise.resolve(run(null)))
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(request).toHaveBeenCalledTimes(1)
  expect(fetchDoctorReport).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(25 * 60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(fetchDoctorReport).toHaveBeenCalledTimes(2)
  rail.unmount()
  visibility.mockRestore()
})

it('takes a remark for looked at only once the page of diagnostics shows it', async () => {
  vi.mocked(fetchDoctorReport).mockResolvedValue(report({ prices: 'warn' }))
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const page = mountHealth('en')
  const store = useDiagnosticsStore()
  await vi.advanceTimersByTimeAsync(2000)
  expect(page.findAll('.health-attention .health-finding')).toHaveLength(1)
  expect(store.unseen).toBe(1)
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(store.unseen).toBe(0)
  page.unmount()
  visibility.mockRestore()
})

it('still knows on the next visit what the page of diagnostics showed as it was read', async () => {
  vi.mocked(fetchDoctorReport).mockResolvedValue(report({ prices: 'warn' }))
  const page = mountHealth('en')
  await vi.advanceTimersByTimeAsync(2000)
  expect(page.findAll('.health-attention .health-finding')).toHaveLength(1)
  page.unmount()
  const next = freshStore()
  expect(next.unseen).toBe(0)
  next.record(report({ prices: 'warn', schema: 'fail' }, 1))
  expect(next.unseen).toBe(1)
})
