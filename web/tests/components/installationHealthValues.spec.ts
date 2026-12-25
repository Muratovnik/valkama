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

it.each([
  ['en', '8,057'],
  ['ru', '8\u{A0}057'],
])(
  'writes a count with its thousands apart, and a port as the name it is, in %s',
  async (locale, lost) => {
    const data = structuredClone(report)
    const found = (id: string, code: string, parameters: Record<string, number>) => ({
      ...data.levels[0].checks[0],
      id,
      status: 'warn' as const,
      presentation: { code, parameters },
    })
    data.status = 'warn'
    data.summary = { ...data.summary, warn: 2 }
    data.levels[0].status = 'warn'
    data.levels[0].checks.push(
      found('archive', 'transcript-archive-attention', { lost: 8057, orphans: 0, pending: 0 }),
      found('port', 'listener-offline', { port: 8642 }),
    )
    vi.mocked(fetchDoctorReport).mockResolvedValueOnce(validateDoctorReport(data))
    const wrapper = mountHealth(locale)
    await flushPromises()
    expect(wrapper.get('[data-check="archive"]').text()).toContain(lost)
    expect(wrapper.get('[data-check="port"]').text()).toContain('8642')
    wrapper.unmount()
  },
)
