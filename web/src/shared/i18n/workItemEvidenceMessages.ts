/**
 * What stands behind each condition of a task (`conditionEvidence.ts`): the line that counts it
 * over the answers of a review, the mark on one condition, and what the changes add under them.
 */
export const workItemEvidenceMessages = {
  en: {
    line: 'Conditions {n}: {parts}',
    none: 'The task has no conditions.',
    noneAtAll: 'The task has no conditions and no recorded checks: only the agent’s word.',
    count: {
      run: 'checked by a run {n}',
      word: 'on the agent’s word {n}',
      person: 'ticked by you {n}',
      failed: 'check failed {n}',
      stale: 'check out of date {n}',
      unknown: 'check result unknown {n}',
      confirm: 'waiting for a second tick {n}',
      open: 'not done {n}',
    },
    mark: {
      run: 'Checked by a run',
      word: 'On the agent’s word',
      skip: 'On the agent’s word, no check',
      person: 'Ticked by you',
      failed: 'The check failed',
      stale: 'The check is out of date',
      unknown: 'The check result is unknown',
      confirm: 'Waiting for a second tick',
      open: 'Not done',
    },
    paths: 'Changed files missing from the outcome: {n}',
    more: 'More about the task',
  },
  ru: {
    line: 'Условий {n}: {parts}',
    none: 'Условий у задачи нет.',
    noneAtAll: 'У задачи нет ни условий, ни записанных проверок: только слова агента.',
    count: {
      run: 'проверено запуском {n}',
      word: 'со слов агента {n}',
      person: 'отмечено вами {n}',
      failed: 'проверка не прошла {n}',
      stale: 'проверка устарела {n}',
      unknown: 'итог проверки неизвестен {n}',
      confirm: 'ждёт повторной отметки {n}',
      open: 'не выполнено {n}',
    },
    mark: {
      run: 'Проверено запуском',
      word: 'Со слов агента',
      skip: 'Со слов агента, без проверки',
      person: 'Отмечено вами',
      failed: 'Проверка не прошла',
      stale: 'Проверка устарела',
      unknown: 'Итог проверки неизвестен',
      confirm: 'Ждёт повторной отметки',
      open: 'Не выполнено',
    },
    paths: 'Изменённые файлы, не названные в итоге: {n}',
    more: 'Ещё о задаче',
  },
}
