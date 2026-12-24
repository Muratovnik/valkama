/** What stands behind each condition of a task (`conditionEvidence.ts`) and what its changes add. */
export const workItemEvidenceMessages = {
  en: {
    checked: '{n} of {total} checked by a run',
    skipped: 'no check: {reason}',
    mark: {
      current: 'Checked by a run',
      failed: 'The check failed',
      stale: 'The check is out of date',
      unknown: 'The check result is unknown',
    },
    paths: 'Changed files missing from the outcome: {n}',
  },
  ru: {
    checked: 'Проверено запуском {n} из {total}',
    skipped: 'без проверки: {reason}',
    mark: {
      current: 'Проверено запуском',
      failed: 'Проверка не прошла',
      stale: 'Проверка устарела',
      unknown: 'Итог проверки неизвестен',
    },
    paths: 'Изменённые файлы, не названные в итоге: {n}',
  },
}
