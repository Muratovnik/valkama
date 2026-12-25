/**
 * The longest data the Volumes page meets: goals six levels deep under titles of a sentence and a
 * half, commits whose subjects and repositories run long, and work outside goals under long names
 * with five digits in every category.
 */
import { goalRow, spentOf } from '../support/volumesDouble.ts'

const TITLE =
  'Move the volumes read onto the new work model, counting what each stage spent and judging the estimates by the closed tasks of the alpha/beta/gamma service'

/** A goal six levels deep, each level under a title of a sentence and a half, with large figures. */
export function deepGoals() {
  let deep = goalRow({
    reference: 'MAIN-17',
    kind: 'stage',
    parent: 'MAIN-16',
    title: TITLE,
    total: 12,
    closed: 3,
    spent: spentOf(123 * 3600 + 45 * 60, 12_345_678),
    spentWithCancelled: spentOf(234 * 3600 + 5 * 60, 23_456_789),
    remaining: { seconds: 98 * 3600, anew: 9_876_543, basis: 17, estimated: 5, unestimated: 2 },
  })
  for (let level = 6; level >= 1; level -= 1)
    deep = goalRow({
      reference: `MAIN-1${level}`,
      kind: level === 1 ? 'goal' : 'stage',
      parent: level === 1 ? null : `MAIN-1${level - 1}`,
      title: `${TITLE} (level ${level})`,
      total: 120,
      closed: 33,
      baseline: 140,
      spent: spentOf(1234 * 3600 + 45 * 60, 123_456_789),
      spentWithCancelled: spentOf(2345 * 3600 + 5 * 60, 234_567_890),
      remaining: {
        seconds: 987 * 3600,
        anew: 98_765_432,
        basis: 170,
        estimated: 50,
        unestimated: 2,
      },
      children: [deep],
    })
  return [deep]
}

/** Commits with no task with long subjects and a repository named at length. */
export const COMMITS = Array.from({ length: 3 }, (_, at) => ({
  repository: 'alpha-service-backend',
  display_name: 'Alpha service backend monorepo',
  hash: `abcdef0${at}23456789`,
  subject:
    'Fix the parser of the volumes read so that a goal of eight levels sums its stages and reports the tasks begun before usage was counted',
  committed_at: '2026-03-02T10:00:00Z',
  session: 'c0ffee00-1111-4222-8333-444455556666',
  agent: null,
  client: 'claude',
  reported_at: '2026-03-02T10:00:05Z',
}))

/** A row's figures outside goals at their largest: five digits in every category. */
const LARGEST = {
  triage: 98_765,
  deferred: 97_654,
  ready: 96_543,
  active: 95_432,
  review: 94_321,
  completed: 93_210,
  blocked: 92_099,
  cancelled: 90_988,
}

/** Work outside goals under long names, by project and by label, each row at the largest figures. */
export const OUTSIDE = {
  byProject: [
    {
      project: 'alpha',
      name: 'Alpha service backend monorepo with the volumes read and its migration tooling',
      categories: LARGEST,
    },
    ...Array.from({ length: 4 }, (_, at) => ({
      project: `project-${at}`,
      name: `Project ${at}`,
      categories: LARGEST,
    })),
    { project: null, categories: LARGEST },
  ],
  byLabel: [
    { label: 'needs an owner decision before the release candidate', categories: LARGEST },
    ...Array.from({ length: 4 }, (_, at) => ({ label: `label ${at}`, categories: LARGEST })),
    { label: null, categories: LARGEST },
  ],
}
