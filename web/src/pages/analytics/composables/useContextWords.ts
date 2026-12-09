/**
 * The words of the context composition: a class by its name, a source by the word the vocabulary
 * fixes for its subject or as the client wrote it, the skill listing and its shares, and a reason
 * of «Not attributed». A class, subject or reason this build has no word for stands as the answer
 * names it, so a class a newer server adds is shown rather than refused.
 */
import { useI18n } from 'vue-i18n'

import type { ContextLine } from '@/pages/analytics/utils/contextLines.ts'

/** The subjects the vocabulary fixes, by class and subject, and the word each is said by. */
const SUBJECT_WORDS: Readonly<Record<string, string>> = {
  'base/system': 'system',
  'base/tools:builtin': 'toolsBuiltin',
  'instructions/global': 'global',
  'instructions/project': 'project',
  'instructions/nested': 'nested',
  'instructions/rules': 'rules',
  'user/text': 'text',
  'user/queued': 'queued',
  'compaction/summary': 'summary',
  'output/response': 'response',
}

/** Whether a line is named by its subject as the client wrote it: drawn as code. */
const isCode = (line: ContextLine) =>
  (line.role === 'source' || line.role === 'share') &&
  line.subject !== null &&
  !(`${line.klass}/${line.subject}` in SUBJECT_WORDS)

export function useContextWords() {
  const i18n = useI18n()
  const { t } = i18n

  const known = (key: string, otherwise: string) => (i18n.te(key) ? t(key) : otherwise)

  /** A class by its name. */
  const className = (klass: string) => known(`analytics.context.classes.${klass}`, klass)

  /** A reason of «Not attributed». */
  const reason = (key: string) => known(`analytics.context.reasons.${key}`, key)

  /** A line's name. */
  function name(line: ContextLine): string {
    if (line.role === 'class') return className(line.klass)
    if (line.role === 'listing') return t('analytics.context.listing')
    if (line.role === 'rest') return t('analytics.context.rest', { count: line.count }, line.count)
    if (line.role === 'share') return line.subject ?? t('analytics.context.noShare')
    if (line.subject === null) return t('analytics.context.unnamed')
    const word = SUBJECT_WORDS[`${line.klass}/${line.subject}`]
    return word ? t(`analytics.context.subjects.${word}`) : line.subject
  }

  return { className, isCode, name, reason, t }
}
