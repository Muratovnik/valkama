import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { fetchDoctorReport, validateDoctorReport } from '@/shared/api/doctorApi.ts'

import { mountHealth, report } from '../support/installationHealth.ts'

vi.mock('@/shared/api/doctorApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/doctorApi.ts')>()),
  fetchDoctorReport: vi.fn(),
}))

it.each([
  ['en', 'a client that gave no name\u{A0}\u{2014} 2', 'tidy-script\u{A0}\u{2014} 363'],
  ['ru', 'клиент без имени\u{A0}\u{2014} 2', 'tidy-script\u{A0}\u{2014} 363'],
])('names who wrote without a session in %s', async (locale, unnamed, script) => {
  const data = structuredClone(report)
  const wrote = (id: string, status: 'ok' | 'warn', client: string, count: number) => ({
    ...data.levels[0].checks[0],
    id,
    status,
    presentation: {
      code: id,
      parameters: {
        count,
        hours: 24,
        at: '2026-08-24T08:00:00.000Z',
        clients: [{ client, count }],
      },
    },
  })
  data.status = 'warn'
  data.summary = { ...data.summary, ok: 2, warn: 1 }
  data.levels[0].status = 'warn'
  data.levels[0].checks.push(
    wrote('planning-write-identity-fallback', 'warn', '', 2),
    wrote('planning-write-other-clients', 'ok', 'tidy-script', 363),
  )
  vi.mocked(fetchDoctorReport).mockResolvedValueOnce(validateDoctorReport(data))
  const wrapper = mountHealth(locale)
  await flushPromises()
  const fault = wrapper.get('[data-check="planning-write-identity-fallback"]').text()
  expect(fault).toContain(unnamed)
  expect(fault).not.toContain(script)
  expect(wrapper.get('.health-passed').text()).toContain(script)
  wrapper.unmount()
})
