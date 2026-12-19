import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { distinguishedSpaceName, projectName } from '@/shared/lib/spaceNames.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What the questions window says of what its list is narrowed to. */
export type QuestionScopeWords = {
  /** The chip over the list: the space, its project and the filter's kinds and labels. */
  chip: string
  /** The chip's way back to every space's questions. */
  exit: string
  /** The window's subtitle: where the questions stand and on which tasks; empty when nowhere. */
  subtitle: string
}

/**
 * The words of the window's narrowing. The space and the project are named as the context bar
 * names them (`spaceName`, `projectName`), a kind as the Volumes page's filter names it, and a
 * label as it is written. Directory questions are local; the results tab still follows the board.
 */
export function questionScopeWords(
  scope: QuestionScope | null,
  spaces: readonly SpaceName[],
  t: Translate,
  { section, outside }: { section: string; outside?: boolean } = { section: 'questions' },
): QuestionScopeWords {
  const space = scope?.space ? distinguishedSpaceName(spaces, scope.space) : null
  if (section === 'findings') {
    const whole = space ? t('requests.hub.findingsSpace', { space }) : t('requests.hub.findingsAll')
    const filtered = scope && (scope.project || scope.kinds.length || scope.labels.length)
    return {
      chip: space ?? '',
      exit: t('requests.hub.findingsExit'),
      subtitle: filtered ? t('requests.hub.findingsWhole', { whole }) : whole,
    }
  }
  const words = taskScopeWords(scope, space, spaces, t)
  if (section !== 'results') {
    if (!scope) return { ...words, subtitle: t('requests.everywhere') }
    if (scope.ownQuestionsOnly && space)
      return {
        ...words,
        subtitle: t('requests.ownSpace', { space }),
        chip: t('requests.backToAll'),
      }
    return words
  }
  return {
    chip: outside ? (space ?? '') : words.chip,
    exit: t('requests.hub.resultsExit'),
    subtitle: outside
      ? ''
      : [t('requests.hub.resultsSource'), words.subtitle].filter(Boolean).join(' '),
  }
}

function taskScopeWords(
  scope: QuestionScope | null,
  space: string | null,
  spaces: readonly SpaceName[],
  t: Translate,
): QuestionScopeWords {
  if (!scope) return { chip: '', exit: '', subtitle: '' }
  const project =
    scope.space && scope.project ? projectName(spaces, scope.space, scope.project) : null
  const kinds = scope.kinds.map((kind) => t(`workItem.kind.${kind}`))
  const chip = [space, project, ...kinds, ...scope.labels].filter(Boolean).join(' · ')
  let where = ''
  if (space)
    where = project
      ? t('requests.scopeProject', { space, project })
      : t('requests.scopeSpace', { space })
  const tasks = [
    kinds.length ? t('requests.tasksOfKind', { kind: kinds.join(', ') }) : '',
    scope.labels.length ? t('requests.tasksLabelled', { label: scope.labels.join(', ') }) : '',
  ]
    .filter(Boolean)
    .join(' ')
  let subtitle = where
  if (tasks)
    subtitle = where
      ? t('requests.scopeTasks', { scope: where, tasks })
      : t('requests.scopeTasksOnly', { tasks })
  return {
    chip,
    exit: space ? t('requests.scopeAll', { space: chip }) : t('requests.scopeAllTasks'),
    subtitle,
  }
}
