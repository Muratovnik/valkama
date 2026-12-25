/**
 * A finding's parameters as the page shows them, in the reader's language.
 *
 * The server sends facts rather than sentences: a client id, an ISO time, an
 * enumerated state. Filled into a catalog sentence raw, they read as
 * `claude 2026-11-05T09:12:00Z` or `enabled` in the middle of Russian text, so
 * each kind becomes words here, once, before the catalog fills its placeholders. A count gets its
 * thousands apart, but a port, which is a name written in digits.
 */
import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import { ISO } from '@/shared/api/platformApiGuards.ts'

interface Words {
  /** A server time as every place writes one (`useMoment`); text that is no time stays as it is. */
  moment: (value: string) => string
  /** A count as every place writes one, its thousands apart. */
  n: (value: number) => string
  t: (key: string) => string
  te: (key: string) => boolean
}

type Scalar = string | number | boolean
type Shown = Record<string, Scalar>

/** The built-in sources, by their entry in `platform.integrations`. */
const ADAPTER_LABELS: Readonly<Record<string, string>> = {
  'claude-code-execution': 'claudeCode',
  'codex-execution': 'codex',
  'claude-journal-telemetry': 'claudeJournal',
  'codex-rollout-telemetry': 'codexRollout',
  'git-artifacts': 'git',
}

function shownText(
  check: Pick<DoctorCheck, 'presentation'>,
  name: string,
  value: string,
  words: Words,
): string {
  const label =
    name === 'adapter' && Object.hasOwn(ADAPTER_LABELS, value) ? ADAPTER_LABELS[value] : undefined
  if (label) return words.t(`platform.integrations.${label}`)
  // An enumerated value has its words beside the finding that sends it.
  const key = `health.finding.${check.presentation.code}.values.${name}.${value}`
  if (words.te(key)) return words.t(key)
  return ISO.test(value) ? words.moment(value) : value
}

/**
 * Each entry of a list by its title, or its id when it has none, and its time or count. A write's
 * entry has three words of its own, so the writes stand a line each.
 */
function shownList(name: string, entries: readonly Record<string, Scalar>[], words: Words): string {
  return entries
    .map((entry) => {
      if (name === 'writes') {
        const word = (kind: string, value: Scalar = '') => {
          const key = `doctorView.${kind}.${String(value)}`
          return words.te(key) ? words.t(key) : String(value)
        }
        return [
          word('writeState', entry.state),
          word('writeSource', entry.source),
          typeof entry.count === 'number' ? words.n(entry.count) : '',
        ].join(' · ')
      }
      const title = String(entry.title ?? entry.client ?? '') || words.t('doctorView.unnamedClient')
      const at = typeof entry.at === 'string' ? words.moment(entry.at) : ''
      if (typeof entry.count === 'number') return `${title}\u{A0}\u{2014} ${words.n(entry.count)}`
      return at ? `${title}: ${at}` : title
    })
    .join(name === 'writes' ? '\n' : '; ')
}

export function findingParameters(check: Pick<DoctorCheck, 'presentation'>, words: Words): Shown {
  const shown: Shown = {}
  for (const [name, value] of Object.entries(check.presentation.parameters)) {
    if (Array.isArray(value)) shown[name] = shownList(name, value, words)
    else if (typeof value === 'string') shown[name] = shownText(check, name, value, words)
    else shown[name] = typeof value === 'number' && name !== 'port' ? words.n(value) : value
  }
  return shown
}
