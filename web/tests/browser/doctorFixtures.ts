/**
 * A doctor report with one of each kind, across the levels it answers in.
 *
 * Its own file for the reason the execution and memory fixtures got one:
 * `backend.ts` is a route table, not a place where every module's payload
 * accumulates until nobody can read it.
 *
 * The failure sits in the last level on purpose. Level order is causal rather
 * than severity-ordered, so a red Connections under a green Installation is
 * exactly the arrangement a severity sort would wrongly rearrange.
 */

export const doctorReport = {
  checked_at: '2026-08-24T08:30:00Z',
  facts: [],
  interface_version: 'valkama-doctor',
  status: 'fail',
  summary: { off: 0, ok: 1, warn: 1, fail: 1, unknown: 0 },
  levels: [
    {
      id: 'installation',
      title: 'Installation',
      status: 'ok',
      checks: [
        {
          id: 'store-schema',
          title: 'Store schema',
          status: 'ok',
          detail: 'schema 5',
          fix: '',
          presentation: { code: 'store-schema-supported', parameters: { stored: 5 } },
        },
      ],
    },
    {
      id: 'projects',
      title: 'Projects',
      status: 'warn',
      checks: [
        {
          id: 'registry',
          title: 'Project registry',
          status: 'warn',
          detail: '0 project(s) from C:\\Users\\operator\\AppData\\Local\\Valkama\\projects.json',
          fix: 'Run valkama projects check. It reads the list and the inventory it is made from.',
          presentation: {
            code: 'registry-unavailable',
            parameters: {
              count: 0,
              path: 'C:\\Users\\operator\\AppData\\Local\\Valkama\\projects.json',
            },
          },
        },
      ],
    },
    { id: 'capabilities', title: 'Capabilities', status: 'unknown', checks: [] },
    {
      id: 'connections',
      title: 'Connections',
      status: 'fail',
      checks: [
        {
          id: 'listener',
          title: 'Listener identity',
          status: 'fail',
          detail: 'the listener serves a different build',
          fix: 'Publish this checkout with `launcher install`.',
          presentation: { code: 'listener-stale', parameters: { port: 8642 } },
        },
      ],
    },
  ],
}

/** The localized adapter title and optional sources are wider than a phone card on a single line. */
export const narrowDoctorReport = {
  ...doctorReport,
  summary: { off: 1, ok: 1, warn: 2, fail: 1, unknown: 0 },
  levels: [
    ...doctorReport.levels,
    {
      id: 'custom',
      title: 'Дополнительные источники',
      status: 'warn',
      checks: [
        {
          id: 'long-source',
          status: 'warn',
          title: 'Источник',
          detail: 'Synthetic adapter',
          fix: 'Synthetic remedy',
          presentation: {
            code: 'adapter-unavailable',
            parameters: { adapter: 'Локальный журнал диагностики длительных сессий разработки' },
          },
        },
        {
          id: 'optional-journal',
          status: 'off',
          title: 'Журнал',
          detail: 'Synthetic optional journal',
          fix: 'Synthetic setup',
          presentation: {
            code: 'adapter-unconfigured',
            parameters: { adapter: 'claude-journal-telemetry' },
          },
        },
      ],
    },
  ],
}
