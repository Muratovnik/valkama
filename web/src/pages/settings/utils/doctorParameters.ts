/**
 * A finding's parameters as the page shows them, in the reader's language.
 *
 * The server sends facts rather than sentences: a client id, an ISO time, an
 * enumerated state. Filled into a catalog sentence raw, they read as
 * `claude 2026-11-05T09:12:00Z` or `enabled` in the middle of Russian text, so
 * each kind becomes words here, once, before the catalog fills its placeholders.
 */
import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import { ISO } from '@/shared/api/platformApiGuards.ts'

interface Words {
  locale: string
  /** vue-i18n's `d`, with the interface's named date formats. */
  d: (value: Date, format: 'moment' | 'time') => string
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

/** A server time in the reader's locale; text that is not a time stays as it is. */
export function formatMoment(value: string, words: Pick<Words, 'd' | 'locale'>): string {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.valueOf())) return value
  const today = new Date()
  if (parsed.toDateString() === today.toDateString()) {
    // «today»: vue-i18n names no relative time, so the platform writes it.
    const day = new Intl.RelativeTimeFormat(words.locale, { numeric: 'auto' }).format(0, 'day')
    return `${day}, ${words.d(parsed, 'time')}`
  }
  return words.d(parsed, 'moment')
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
  return ISO.test(value) ? formatMoment(value, words) : value
}

/** Each entry of a list by its title, or its id when it has none, and its time or count. */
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
          String(entry.count ?? ''),
        ].join(' · ')
      }
      const title = String(entry.title ?? entry.client ?? '') || words.t('doctorView.unnamedClient')
      const at = typeof entry.at === 'string' ? formatMoment(entry.at, words) : ''
      if (typeof entry.count === 'number') return `${title}\u{A0}\u{2014} ${String(entry.count)}`
      return at ? `${title}: ${at}` : title
    })
    .join('; ')
}

export function findingParameters(check: Pick<DoctorCheck, 'presentation'>, words: Words): Shown {
  const shown: Shown = {}
  for (const [name, value] of Object.entries(check.presentation.parameters)) {
    if (Array.isArray(value)) shown[name] = shownList(name, value, words)
    else if (typeof value === 'string') shown[name] = shownText(check, name, value, words)
    else shown[name] = value
  }
  return shown
}
