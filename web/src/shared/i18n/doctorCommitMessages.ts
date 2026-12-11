/*
 * What `doctor` says about Valkama's Git commit hook and the commit records it leaves, by
 * presentation code, in both languages. `web/tests/serverFixtures.test.ts` holds this list
 * to the codes the server names.
 */

export const doctorCommitMessages = {
  en: {
    'commit-hook-installed': {
      title: 'Git commit hook',
      detail: 'Git runs {names} for commits.',
    },
    'commit-hook-missing': {
      title: 'Git commit hook is missing',
      detail: 'Git has no hook named {names} for this account.',
      fix: 'Run valkama git-hook install, or valkama setup --apply. Then Valkama attaches each commit an agent session makes to the task the session holds.',
    },
    'commit-hook-stale': {
      title: 'Git commit hook runs another launcher',
      detail: 'The command or event for {names} differs from the installed launcher settings.',
      fix: 'Run valkama git-hook install; valkama launcher install does the same for every hook that is there.',
    },
    'commit-hook-disabled': {
      title: 'Git commit hook is switched off',
      detail: 'Git skips {names} because the hook is disabled.',
      fix: 'Remove the setting with git config --global --unset hook.<name>.enabled to run the hook again.',
    },
    'commit-hook-unsupported': {
      title: 'Git runs no commit hooks from its configuration',
      detail: 'Git does not list {names} among its hooks.',
      fix: 'Install a Git that runs hooks from its configuration. Until then the closing check still names the commits no hook reported.',
    },
    'commit-records-current': {
      title: 'Commit records',
      detail: '{waiting} commit records are waiting; none has waited for over an hour.',
    },
    'commit-records-waiting': {
      title: 'Commit records wait for over an hour',
      detail: '{count} commit records have waited for over an hour; the oldest is from {oldest}.',
      fix: 'Start any MCP session or serve: its sweep takes the records older than an hour every ten minutes.',
    },
    'commit-records-rejected': {
      title: 'Commit records set aside',
      detail: '{rejected} unreadable commit records were set aside in {paths}.',
      fix: 'Read the files in commits/rejected/; they are never retried. Delete each one once it is understood.',
    },
    'commit-records-waiting-rejected': {
      title: 'Commit records wait and were set aside',
      detail:
        '{count} commit records have waited for over an hour; the oldest is from {oldest}. {rejected} unreadable commit records were set aside in {paths}.',
      fix: 'Start any MCP session or serve: its sweep takes the records older than an hour every ten minutes. Read the files in commits/rejected/; they are never retried. Delete each one once it is understood.',
    },
  },
  ru: {
    'commit-hook-installed': {
      title: 'Git-хук коммитов',
      detail: 'При записи коммита Git запускает {names}.',
    },
    'commit-hook-missing': {
      title: 'Git-хук коммитов не установлен',
      detail: 'В настройках Git отсутствует хук {names}.',
      fix: 'Выполните valkama git-hook install или valkama setup --apply. После этого Valkama прикрепляет каждый коммит, сделанный в сессии агента, к задаче, которую держит сессия.',
    },
    'commit-hook-stale': {
      title: 'Хук коммитов — Настройки устарели',
      detail: 'Команда или событие хука {names} отличается от настроек программы запуска.',
      fix: 'Выполните valkama git-hook install; valkama launcher install делает то же для каждого стоящего хука.',
    },
    'commit-hook-disabled': {
      title: 'Git-хук коммитов выключен',
      detail: 'Хук {names} отключён в настройках Git.',
      fix: 'Снимите настройку командой git config --global --unset hook.<name>.enabled, чтобы хук снова запускался.',
    },
    'commit-hook-unsupported': {
      title: 'Git не запускает хуки коммитов из своей конфигурации',
      detail: 'Git не показывает {names} среди своих хуков.',
      fix: 'Установите Git, который запускает хуки из конфигурации. До этого проверка при закрытии задачи всё равно называет коммиты, о которых хук не сообщил.',
    },
    'commit-records-current': {
      title: 'Записи коммитов',
      detail: 'Записей о коммитах ждут: {waiting}; ни одна не ждёт дольше часа.',
    },
    'commit-records-waiting': {
      title: 'Записи коммитов ждут больше часа',
      detail: 'Записей о коммитах ждут больше часа: {count}; самая ранняя от {oldest}.',
      fix: 'Запустите любую сессию MCP или serve: её очистка забирает записи старше часа каждые десять минут.',
    },
    'commit-records-rejected': {
      title: 'Записи коммитов отложены',
      detail: 'Нечитаемых записей о коммитах отложено: {rejected}, в {paths}.',
      fix: 'Прочитайте файлы в commits/rejected/: повторно они не обрабатываются. Удаляйте каждый, когда причина понятна.',
    },
    'commit-records-waiting-rejected': {
      title: 'Записи коммитов ждут и отложены',
      detail:
        'Записей о коммитах ждут больше часа: {count}; самая ранняя от {oldest}. Нечитаемых записей о коммитах отложено: {rejected}, в {paths}.',
      fix: 'Запустите любую сессию MCP или serve: её очистка забирает записи старше часа каждые десять минут. Прочитайте файлы в commits/rejected/: повторно они не обрабатываются. Удаляйте каждый, когда причина понятна.',
    },
  },
}
