import assert from 'node:assert/strict'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'

import { test } from 'vitest'

import { sweepParts, sweepWriter } from './sweep/sweepOutput.ts'
import { conditionsKey, sweepPartsStore } from './sweep/sweepParts.ts'

test('the output must be a strict child of tmp on the same drive or share', () => {
  const root = 'C:/work/tmp'
  for (const path of ['D:/out', '//another/share/out', root, 'C:/work/dist', `${root}/.. /out`])
    assert.throws(() => sweepParts(root, path, win32))
  assert.deepEqual(sweepParts(root, 'c:/work/tmp/..safe/run', win32), ['..safe', 'run'])
})

test('a rerun replaces only its report, even with a second link to the old file', () => {
  const root = mkdtempSync(join(tmpdir(), 'valkama-sweep-'))
  try {
    const out = join(root, 'tmp', 'run', 'nested')
    const write = sweepWriter(join(root, 'tmp'), out)
    const target = join(out, 'sweep.json')
    write('old')
    linkSync(target, join(root, 'before'))
    write('new')
    assert.equal(readFileSync(target, 'utf8'), 'new')
    assert.equal(readFileSync(join(root, 'before'), 'utf8'), 'old')
    assert.deepEqual(readdirSync(out), ['sweep.json'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('links at startup and links substituted while the browser runs cannot redirect the report', () => {
  const root = mkdtempSync(join(tmpdir(), 'valkama-sweep-'))
  try {
    const scratch = join(root, 'tmp')
    const out = join(scratch, 'run')
    const elsewhere = join(root, 'outside')
    mkdirSync(elsewhere)
    const write = sweepWriter(scratch, out)
    writeFileSync(join(elsewhere, 'sweep.json'), 'keep')
    renameSync(out, join(root, 'before'))
    symlinkSync(elsewhere, out, 'junction')
    assert.throws(() => write('changed'))
    assert.throws(() => sweepWriter(scratch, join(out, 'new')))
    assert.equal(readFileSync(join(elsewhere, 'sweep.json'), 'utf8'), 'keep')
    assert.deepEqual(readdirSync(elsewhere), ['sweep.json'])
    const second = join(scratch, 'fresh')
    const save = sweepWriter(scratch, second)
    symlinkSync(elsewhere, join(second, 'sweep.json'), 'junction')
    assert.throws(() => save('changed'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a run cut off goes on from the first section not done, under its own conditions alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'valkama-sweep-'))
  try {
    const scratch = join(root, 'tmp')
    const out = join(scratch, 'run')
    const jobs = ['1440 quota/week', '1440 *', '390 quota/week', '390 *']
    /** Walks the jobs in turn as a run does; `cut` is the job it dies on, `fails` one it could not read. */
    async function run(copy: string, { cut = '', fails = '' } = {}) {
      const key = conditionsKey({ identity: 'build', data: copy })
      const parts = sweepPartsStore<{ job: string; notes: string[] }>(scratch, out, key)
      const walked: string[] = []
      const report: unknown[] = []
      for (const job of jobs) {
        const { part } = await parts.take(job, () => {
          if (job === cut) return Promise.reject(new Error('cut off'))
          walked.push(job)
          return Promise.resolve({ job, notes: job === fails ? [`failed: ${job}`] : [] })
        })
        report.push(part)
      }
      return { parts, report, walked }
    }
    const whole = await run('whole')
    await assert.rejects(run('first', { cut: jobs[2], fails: jobs[1] }), /cut off/)

    const other = await run('second')
    assert.deepEqual(other.walked, jobs)
    const resumed = await run('first')
    assert.deepEqual(resumed.walked, jobs.slice(1))
    assert.equal(resumed.parts.resumed(), 1)
    assert.deepEqual(resumed.report, whole.report)
    const begun = new Date()
    assert.ok(resumed.parts.earliest(begun) <= begun)

    for (const { parts } of [whole, other, resumed]) parts.clear()
    assert.deepEqual(readdirSync(out), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
