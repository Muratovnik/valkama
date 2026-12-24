import { basename } from 'node:path'

import type { FullConfig, FullResult, Reporter, Suite, TestCase } from '@playwright/test/reporter'

import { bundleContent } from './browserBundle.ts'
import { bundleVariable } from './browserRun.ts'
import { runName, shotRunVariable } from './keptShots.ts'
import { recordVariable, writeRecord } from './runSummary.ts'

/** A test the run selected: which, under what conditions, and how each try of it ended. */
interface CaseRow {
  /** The kinds of its annotations, such as `skip` or `fail`, without their text. */
  annotations: string[]
  /** The status the test asks for: `failed` for one marked to fail. */
  expected: TestCase['expectedStatus']
  file: string
  outcome: ReturnType<TestCase['outcome']>
  project: string
  /** Which repeat it is under `--repeat-each`, from 0. */
  repeat: number
  /** The status of each try, the retries after the first; empty for a test that never ran. */
  statuses: string[]
  timeout: number
  title: string
}

function caseRow(test: TestCase): CaseRow {
  return {
    project: test.parent.project()?.name ?? '',
    file: basename(test.location.file),
    // The root, project and file suites lead the path: the rest is the describes and the test.
    title: test.titlePath().slice(3).join(' › '),
    repeat: test.repeatEachIndex,
    expected: test.expectedStatus,
    outcome: test.outcome(),
    statuses: test.results.map((result) => result.status),
    timeout: test.timeout,
    annotations: [...new Set(test.annotations.map((annotation) => annotation.type))].toSorted(),
  }
}

/**
 * Writes every test a recorded browser run selected, with how it ended, and the content of the
 * bundle the run verified as `logs/browser-cases-<run>.json` in the run record: a file of its own
 * for each run, so a second run in one record, or on one port, replaces nothing. The run's log
 * names the file, and `python tests/run_record.py cases OLD NEW` compares two. A run outside a
 * record writes none, and neither does one that ended before any test ran. A run that is killed
 * leaves none either, and one that was stopped says so in `status`.
 */
export default class CaseRecord implements Reporter {
  private config: FullConfig | undefined
  private errors = 0
  private ran = false
  private tests: TestCase[] = []

  onBegin(config: FullConfig, suite: Suite): void {
    this.config = config
    this.tests = suite.allTests()
  }

  onError(): void {
    this.errors += 1
  }

  onTestEnd(): void {
    this.ran = true
  }

  onEnd(result: FullResult): void {
    if (!this.ran || !this.config || !process.env[recordVariable]) return
    const bundle = process.env[bundleVariable]
    const name = `browser-cases-${basename(process.env[shotRunVariable] ?? runName(result.startTime))}.json`
    const note = writeRecord(name, {
      format: 1,
      started: result.startTime.toISOString(),
      status: result.status,
      errors: this.errors,
      workers: this.config.workers,
      projects: this.config.projects.map(({ name: project, repeatEach, retries, use }) => ({
        name: project,
        repeatEach,
        retries,
        use,
      })),
      bundle: bundle ? bundleContent(bundle) : null,
      cases: this.tests.map((test) => caseRow(test)),
    })
    const kept = `Cases: ${this.tests.length} in logs/${name}`
    process.stdout.write(`${note ?? kept}\n`)
  }

  printsToStdio(): boolean {
    return false
  }
}
