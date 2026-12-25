/*
 * What `doctor` says about Valkama's Git commit hook and the commit records it leaves, by
 * presentation code, in both languages. `web/tests/serverFixtures.test.ts` holds this list
 * to the codes the server names.
 */

export const doctorCommitMessages = {
  en: {
    'commit-hook-installed': {
      title: 'Commit hook',
      answer: 'Installed',
      detail: 'Git runs {names} for commits.',
    },
    'commit-hook-missing': {
      title: 'Agent commits do not reach their tasks',
      detail:
        'Git has no hook named {names}, so Valkama does not learn of the commits sessions make.',
      fix: 'Install the hook with the command below.',
    },
    'commit-hook-stale': {
      title: 'The commit hook is out of date',
      detail:
        'The settings of {names} are from another installation of Valkama, so commits may not reach their tasks.',
      fix: 'Update the hook with the command below.',
    },
    'commit-hook-disabled': {
      title: 'The commit hook is switched off',
      detail: 'Git skips {names}, so Valkama does not learn of the commits sessions make.',
      fix: 'Switch the hook on with the command below.',
    },
    'commit-hook-unsupported': {
      title: 'Git does not run the commit hook',
      detail:
        'This version of Git does not see {names}, so Valkama does not learn of the commits sessions make.',
      fix: 'Update Git to a version that runs hooks from its configuration.',
    },
    'commit-records-current': {
      title: 'Commit records',
      answer: 'Processed',
      detail: '{waiting} commit records are waiting; none has waited for over an hour.',
    },
    'commit-records-waiting': {
      title: 'Some commits have not reached their tasks yet',
      detail: 'Records waiting for over an hour: {count}, the oldest from {oldest}.',
      fix: 'Start any agent session: it takes the records within ten minutes.',
    },
    'commit-records-rejected': {
      title: 'Some commit records could not be read',
      detail:
        'Records set aside: {rejected}, in {paths}. Their commits may be missing from the tasks.',
      fix: 'Look through the files in commits/rejected/ and delete them once the cause is clear.',
    },
    'commit-records-waiting-rejected': {
      title: 'Some commits did not reach their tasks',
      detail:
        'Records waiting for over an hour: {count}, the oldest from {oldest}. Unreadable and set aside: {rejected}, in {paths}.',
      fix: 'Start any agent session, then look through the files in commits/rejected/.',
    },
  },
  ru: {
    'commit-hook-installed': {
      title: 'Хук коммитов',
      answer: 'Установлен',
      detail: 'При записи коммита Git запускает {names}.',
    },
    'commit-hook-missing': {
      title: 'Коммиты агентов не попадают в задачи',
      detail: 'В Git нет хука {names}, поэтому Valkama не узнаёт о коммитах из сессий.',
      fix: 'Установите хук командой ниже.',
    },
    'commit-hook-stale': {
      title: 'Хук коммитов устарел',
      detail:
        'Настройки {names} остались от другой установки Valkama: коммиты могут не попасть в задачи.',
      fix: 'Обновите хук командой ниже.',
    },
    'commit-hook-disabled': {
      title: 'Хук коммитов выключен',
      detail: 'Git пропускает {names}, поэтому Valkama не узнаёт о коммитах из сессий.',
      fix: 'Включите хук командой ниже.',
    },
    'commit-hook-unsupported': {
      title: 'Git не запускает хук коммитов',
      detail: 'Эта версия Git не видит {names}, поэтому Valkama не узнаёт о коммитах из сессий.',
      fix: 'Обновите Git до версии, которая запускает хуки из своей конфигурации.',
    },
    'commit-records-current': {
      title: 'Записи о коммитах',
      answer: 'Обработаны',
      detail: 'Записей о коммитах ждут: {waiting}; ни одна не ждёт дольше часа.',
    },
    'commit-records-waiting': {
      title: 'Часть коммитов ещё не попала в задачи',
      detail: 'Записей ждут больше часа: {count}, самая ранняя от {oldest}.',
      fix: 'Запустите любую сессию агента: она заберёт записи в течение десяти минут.',
    },
    'commit-records-rejected': {
      title: 'Часть записей о коммитах не прочитана',
      detail: 'Отложено записей: {rejected}, в {paths}. Этих коммитов может не быть в задачах.',
      fix: 'Просмотрите файлы в commits/rejected/ и удалите их, когда причина понятна.',
    },
    'commit-records-waiting-rejected': {
      title: 'Часть коммитов не попала в задачи',
      detail:
        'Записей ждут больше часа: {count}, самая ранняя от {oldest}. Не прочитано и отложено: {rejected}, в {paths}.',
      fix: 'Запустите любую сессию агента, затем просмотрите файлы в commits/rejected/.',
    },
  },
}
