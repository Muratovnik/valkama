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
    unfinished: {
      title: 'Not closed: {n}',
      open: 'Condition not met:',
      confirm: 'Condition marked by the former holder:',
      failed: 'The check of a condition failed:',
      question: 'Question without an answer:',
      more: 'More: {n}',
    },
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
    unfinished: {
      title: 'Не закрыто: {n}',
      open: 'Условие не выполнено:',
      confirm: 'Условие отметил прежний исполнитель:',
      failed: 'Проверка условия не прошла:',
      question: 'Вопрос без ответа:',
      more: 'Ещё: {n}',
    },
  },
}
