import { vi } from 'vitest'

import type { ProjectRule, RunnerIo } from '../browser/allowedRun.ts'
import { clipboardSpecs } from '../browser/clipboardSpecs.ts'

export const allowed = ['production-settings.spec.ts', 'ui-buttons.spec.ts']
export const clipboardSpec = 'production-open-session-clipboard.spec.ts'
/** A spec file of the suite whose name no project's pattern takes. */
export const scratch = 'zz-scratch-shots.spec.ts'
/** A spec file a project's pattern takes and its ignore list leaves out. */
export const ignored = 'production-legacy.spec.ts'

export const harnessMatch = /(?:^|[\\/])ui-[a-z0-9-]+\.spec\.ts$/
export const productionMatch = /(?:^|[\\/])production-[a-z0-9-]+\.spec\.ts$/
export const legacyIgnore = /(?:^|[\\/])production-legacy\.spec\.ts$/
export const serverSpecs = [
  'server-analytics-uses.spec.ts',
  'server-description-mentions.spec.ts',
  'server-relates-once.spec.ts',
  'server-workable-queue.spec.ts',
]
const server: ProjectRule = {
  name: 'server',
  testMatch: [/(?:^|[\\/])server-[a-z0-9-]+\.spec\.ts$/],
  testIgnore: [],
  workers: 1,
}

/** Two projects, as a configuration states them: by the start of a spec file's name. */
const projects: ProjectRule[] = [
  { name: 'harness', testMatch: [harnessMatch], testIgnore: [] },
  { name: 'production', testMatch: [productionMatch], testIgnore: [legacyIgnore] },
]

/** Eleven harness specs, one more than a run outside a record may select. */
export const many = Array.from({ length: 11 }, (_, index) => `ui-many-${index + 1}.spec.ts`)

/**
 * A runner whose suite is `allowed`, the clipboard specs and `more`, and whose lists are `lists`;
 * `store` says whether VALKAMA_BROWSER_STORE names a store, and `recorded` whether the run is a
 * step `tests/run_record.py run` records.
 */
export function runner(
  lists: Record<string, string> = {},
  more: readonly string[] = [],
  store = false,
  recorded = false,
) {
  const written: string[][] = []
  const said: string[] = []
  const playwright = vi.fn(
    (
      _args: readonly string[],
      _clipboard: boolean,
      _lease: Parameters<RunnerIo['playwright']>[2],
      _list: string,
    ) => Promise.resolve(0),
  )
  const prepareApp = vi.fn(() => Promise.resolve(0))
  const io: RunnerIo = {
    configuration: () => Promise.resolve({ projects: store ? [server] : projects, workers: 8 }),
    environment: () => ({}),
    playwright,
    prepareApp,
    readList: (file) => lists[file] ?? null,
    recorded: () => recorded,
    say: (line) => said.push(line),
    storeNamed: () => store,
    suiteSpecs: () => [...allowed, ...clipboardSpecs, ...serverSpecs, ...more],
    writeList: (specs) => {
      written.push([...specs])
      return 'list.txt'
    },
  }
  return { io, playwright, prepareApp, said, written }
}
