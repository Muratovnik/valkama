import { basename } from 'node:path'

import type { FullConfig, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter'

/** How a test ended, in the words a summary line uses. */
const outcomeWords = {
  expected: 'passed',
  flaky: 'flaky',
  skipped: 'skipped',
  unexpected: 'failed',
} as const

/**
 * The last lines of a run of the allowed set: every project the configuration declares, with
 * how many tests it selected and how they ended, and the total. A project at 0, or a total
 * below the suite's, is a run that selected less than it was meant to, said where it shows.
 * A listing (`--list`) prints the same lines with no outcomes. A run that ran a test ends with
 * the spec files that did not pass (`notPassed`), which the chain of run records reads in its log.
 */
export default class RunSummary implements Reporter {
  private projects: string[] = []
  private tests: TestCase[] = []
  private ran = false
  private errors = 0

  onBegin(config: FullConfig, suite: Suite): void {
    this.projects = config.projects.map((project) => project.name)
    this.tests = suite.allTests()
  }

  onError(): void {
    this.errors += 1
  }

  onTestEnd(): void {
    this.ran = true
  }

  onEnd(): void {
    const lines = ['', 'Projects:']
    for (const project of this.projects) {
      const tests = this.tests.filter((test) => test.parent.project()?.name === project)
      lines.push(`  ${project}: ${selection(tests)}${this.ended(tests)}`)
    }
    lines.push(`Total: ${selection(this.tests)}`)
    if (this.ran) lines.push(notPassed(this.tests, this.errors))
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
