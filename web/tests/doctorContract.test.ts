import assert from 'node:assert/strict'

import { test } from 'vitest'

import { validateDoctorReport } from '@/shared/api/doctorApi.ts'

function report() {
  return {
    checked_at: '2026-08-24T08:30:00Z',
    facts: [],
    interface_version: 'valkama-doctor',
    levels: [
      {
        checks: [
          {
            detail: 'schema 5',
            fix: '',
            id: 'store-schema',
            presentation: { code: 'store-schema-supported', parameters: { stored: 5 } },
            status: 'ok',
            title: 'Store schema',
          },
        ],
        id: 'installation',
        status: 'ok',
        title: 'Installation',
      },
    ],
    status: 'ok',
    summary: { off: 0, fail: 0, ok: 1, unknown: 0, warn: 0 },
  }
}

test('doctor reports require localized presentation facts and honest counts', () => {
  assert.equal(
    validateDoctorReport(report()).levels[0]?.checks[0]?.presentation.code,
    'store-schema-supported',
  )

  const noTimestamp = { ...report(), checked_at: undefined }
  assert.throws(() => validateDoctorReport(noTimestamp), /doctor\.checked_at: missing field/)

  const wrongSummary = { ...report(), summary: { off: 0, fail: 0, ok: 0, unknown: 0, warn: 0 } }
  assert.throws(
    () => validateDoctorReport(wrongSummary),
    /doctor\.summary: counts do not match checks/,
  )

  const duplicate = report()
  const firstCheck = duplicate.levels[0]?.checks[0]
  assert.ok(firstCheck)
  duplicate.levels[0]?.checks.push({ ...firstCheck })
  duplicate.summary.ok = 2
  assert.throws(() => validateDoctorReport(duplicate), /doctor\.levels: duplicate check id/)
})

function reportWithParameters(parameters: Record<string, number>) {
  const value = report()
  return {
    ...value,
    levels: value.levels.map((level) => ({
      ...level,
      checks: level.checks.map((check) => ({
        ...check,
        presentation: { ...check.presentation, parameters },
      })),
    })),
  }
}

test('doctor parameters accept finite fractional measurements and refuse non-finite ones', () => {
  const measured = reportWithParameters({ seconds: 4_746_789.732, share: 91.5 })
  assert.deepEqual(validateDoctorReport(measured).levels[0]?.checks[0]?.presentation.parameters, {
    seconds: 4_746_789.732,
    share: 91.5,
  })

  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => validateDoctorReport(reportWithParameters({ seconds: value })),
      /doctor\.levels\[0\]\.checks\[0\]\.presentation\.parameters\.seconds: unknown value/,
    )
  }
})

test('reference facts have no severity and accept bounded, flat presentation records', () => {
  const fact = {
    id: 'calls',
    title: 'Write calls',
    detail: 'Recent records',
    presentation: {
      code: 'planning-write-identity',
      parameters: { writes: [{ state: 'confirmed', source: 'codex-meta', count: 3 }] },
    },
  }
  assert.deepEqual(validateDoctorReport({ ...report(), facts: [fact] }).facts, [fact])
  assert.throws(
    () => validateDoctorReport({ ...report(), facts: [fact, fact] }),
    /duplicate fact id/,
  )
  assert.throws(
    () => validateDoctorReport({ ...report(), facts: [{ ...fact, id: 'store-schema' }] }),
    /duplicate fact id/,
  )
  assert.throws(() => validateDoctorReport({ ...report(), facts: [{ ...fact, status: 'warn' }] }))
  assert.throws(() =>
    validateDoctorReport({
      ...report(),
      facts: [
        { ...fact, presentation: { code: 'calls', parameters: { rows: [{ nested: ['id'] }] } } },
      ],
    }),
  )
  assert.throws(() => validateDoctorReport({ ...report(), status: 'off' }))
})
