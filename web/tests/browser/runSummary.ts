import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import type { FullConfig, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter'

/** What `tests/run_record.py run` sets for its command: the directory its record is in. */
export const recordVariable = 'VALKAMA_RUN_RECORD'

/** How many of the longest files the run names. */
const longestFiles = 15

/** How a test ended, in the words a summary line uses. */
const outcomeWords = {
  expected: 'passed',
  flaky: 'flaky',
  skipped: 'skipped',
  unexpected: 'failed',
} as const

/** One spec file's time over the tests of it that ended, in every project it ran in. */
type FileTotal = { file: string; ms: number; projects: Set<string>; tests: number }

/** A file's row of the table, as the run record holds it. */
type FileRow = { file: string; projects: string[]; seconds: number; tests: number }

/**
 * The last lines of a run of the allowed set: every project the configuration declares, with
 * how many tests it selected and how they ended, and the total. A project at 0, or a total
 * below the suite's, is a run that selected less than it was meant to, said where it shows.
 * A listing (`--list`) prints the same lines with no outcomes. A run that ran a test then names
 * its longest spec files (`Longest files:`, the table also written to `logs/browser-files.json`
 * of the run record when one is named), and ends with the spec files that did not pass
 * (`notPassed`), which the chain of run records reads in its log.
 */
export default class RunSummary implements Reporter {
  private projects: string[] = []
  private tests: TestCase[] = []
  private totals = new Map<string, FileTotal>()
  private ran = false
  private errors = 0

  onBegin(config: FullConfig, suite: Suite): void {
    this.projects = config.projects.map((project) => project.name)
    this.tests = suite.allTests()
  }

  onError(): void {
    this.errors += 1
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.ran = true
    const file = basename(test.location.file)
    const total = this.totals.get(file) ?? { file, projects: new Set<string>(), ms: 0, tests: 0 }
    const project = test.parent.project()?.name
    if (project !== undefined) total.projects.add(project)
    total.ms += result.duration
    total.tests += 1
    this.totals.set(file, total)
  }

  onEnd(): void {
    const lines = ['', 'Projects:']
    for (const project of this.projects) {
      const tests = this.tests.filter((test) => test.parent.project()?.name === project)
      lines.push(`  ${project}: ${selection(tests)}${this.ended(tests)}`)
    }
    lines.push(`Total: ${selection(this.tests)}`)
    if (this.ran) {
      const rows = table(this.totals.values())
      lines.push(...longestBlock(rows))
      const note = writeRecord(rows)
      if (note !== undefined) lines.push(note)
      lines.push(notPassed(this.tests, this.errors))
    }
    process.stdout.write(`${lines.join('\n')}\n`)
  }

  printsToStdio(): boolean {
    return true
  }

  /** How the tests ended, once any has run. */
  private ended(tests: readonly TestCase[]): string {
    if (!this.ran) return ''
    const counts = new Map<string, number>()
    for (const test of tests) {
      const word = outcomeWords[test.outcome()]
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
    if (counts.size === 0) return ''
    const parts = [...counts].map(([word, count]) => [count, word].join(' '))
    return ` — ${parts.join(', ')}`
  }
}

/** The spec files by their time, the longest first; a tie goes by file name. */
function table(totals: Iterable<FileTotal>): FileRow[] {
  return [...totals]
    .sort((a, b) => b.ms - a.ms || Number(a.file > b.file) - Number(a.file < b.file))
    .map(({ file, projects, ms, tests }) => ({
      file,
      projects: [...projects].sort(),
      seconds: Math.round(ms) / 1000,
      tests,
    }))
}

/** `Longest files:`, then a line for each of the longest files: its seconds, its tests, its name. */
function longestBlock(rows: readonly FileRow[]): string[] {
  const lines = rows
    .slice(0, longestFiles)
    .map((row) => `  ${row.seconds.toFixed(1)} s  ${row.tests} tests  ${row.file}`)
  return ['Longest files:', ...lines]
}

/**
 * Writes the whole table as `logs/browser-files.json` in the run record the variable names. A
 * failure does not fail the run: it is returned as the one line that says so.
 */
function writeRecord(rows: readonly FileRow[]): string | undefined {
  const record = process.env[recordVariable]
  if (!record) return undefined
  try {
    const logs = join(record, 'logs')
    mkdirSync(logs, { recursive: true })
    writeFileSync(join(logs, 'browser-files.json'), `${JSON.stringify(rows, null, 2)}\n`)
    return undefined
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return `browser-files.json not written: ${reason}`
  }
}

/**
 * `Specs not passed (2): a.spec.ts, b.spec.ts`, or `(0): none`: each spec file with a test that
 * failed, was flaky, was interrupted or did not run, which Playwright's own summary counts but
 * does not name. An error outside every test belongs to no spec, so after one the line says the
 * specs are not known.
 */
export function notPassed(tests: readonly EndedTest[], errors: number): string {
  if (errors > 0) return `Specs not passed: not known, ${errors} outside any test`
  const files = [
    ...new Set(tests.filter((test) => !passed(test)).map((test) => basename(test.location.file))),
  ].sort()
  return `Specs not passed (${files.length}): ${files.join(', ') || 'none'}`
}

/** What `notPassed` reads of a test. */
export type EndedTest = Pick<TestCase, 'expectedStatus' | 'location' | 'outcome'> & {
  results: readonly Pick<TestResult, 'status'>[]
}

/** Whether a test passed, or ran and was skipped as it asked to be. */
function passed(test: EndedTest): boolean {
  const outcome = test.outcome()
  if (outcome === 'expected') return true
  const ranSkipped = test.results.length > 0 && test.results.every((r) => r.status === 'skipped')
  return outcome === 'skipped' && test.expectedStatus === 'skipped' && ranSkipped
}

/** `12 tests in 3 files`, as Playwright's listing says it. */
function selection(tests: readonly TestCase[]): string {
  const files = new Set(tests.map((test) => test.location.file)).size
  return `${tests.length} ${tests.length === 1 ? 'test' : 'tests'} in ${files} ${files === 1 ? 'file' : 'files'}`
}
