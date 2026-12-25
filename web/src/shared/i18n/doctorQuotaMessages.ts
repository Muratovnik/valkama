/*
 * What `doctor` says about the subscription quota's sources -- Claude Code's status line,
 * Valkama's Claude Code mod and the poll of the usage endpoint -- by presentation code, in
 * both languages. `tests/serverFixtures.test.ts` holds this list to the codes the server
 * names.
 */

export const doctorQuotaMessages = {
  en: {
    'quota-statusline-unreadable': {
      title: 'The Claude Code settings cannot be read',
      detail: 'Whether the quota arrives from it is unknown.',
      fix: 'Correct the JSON in settings.json: Claude Code does not read it either.',
    },
    'quota-statusline-off': {
      title: 'Quota from the status line',
      answer: 'Not connected',
      detail: 'The Claude Code status line does not run valkama statusline.',
      fix: 'To connect it, set the command below as the status line command in the Claude Code settings.',
    },
    'quota-statusline-silent': {
      title: 'No quota arrives from the status line',
      detail: 'There were no readings in the last {days} days, so the limits may be out of date.',
      fix: 'Work in Claude Code in a terminal: the VS Code extension has no status line.',
    },
    'quota-statusline-idle': {
      title: 'Quota from the status line',
      answer: 'Arrives from another source',
      detail:
        "The quota arrives from another source, so nothing is missing. Claude Code's status line runs valkama statusline, but only terminal sessions run it, not the VS Code extension; no reading from it reached the store in the last {days} days.",
    },
    'quota-statusline-working': {
      title: 'Quota from the status line',
      answer: 'Arrives',
      detail:
        "Claude Code's status line runs valkama statusline, and a reading from it reached the store in the last {days} days.",
    },
    'quota-mod-unreadable': {
      title: 'The settings of the Claude Code mod cannot be read',
      detail: 'Whether the quota arrives from it is unknown.',
      fix: 'Correct the JSON in the file the technical details name.',
    },
    'quota-mod-off': {
      title: 'Quota from the Claude Code mod',
      answer: 'Not connected',
      detail:
        'The mod valkama-quota is not installed or is switched off. It reads the quota in every session, the VS Code extension’s too.',
      fix: 'To connect it, run the command below in Claude Code in a terminal.',
    },
    'quota-mod-silent': {
      title: 'No quota arrives from the Claude Code mod',
      detail:
        'The mod is on, but there were no readings in the last {days} days, so the limits may be out of date.',
      fix: 'Run the command below, then work in a Claude Code session.',
    },
    'quota-mod-working': {
      title: 'Quota from the Claude Code mod',
      answer: 'Arrives',
      detail:
        "Valkama's Claude Code mod is enabled, and a reading from it reached the store in the last {days} days.",
    },
    'quota-poll-unreadable': {
      title: 'The quota check setting cannot be read',
      detail: 'Whether Valkama asks for the quota by itself is unknown.',
      fix: 'Open the database with the current build of Valkama, then check again.',
    },
    'quota-poll-off': {
      title: 'Automatic quota checks',
      answer: 'Off',
      detail:
        'Valkama does not ask for the Claude Code quota by itself. The Accounts and quota tab switches the checks on.',
    },
    'quota-poll-not-running': {
      title: 'Automatic quota checks have stopped',
      detail:
        'They are on, but the server does not ask for the quota, so the limits may be out of date.',
      fix: 'Start the server with the command below.',
    },
    'quota-poll-waiting': {
      title: 'Automatic quota checks',
      answer: 'Waiting for the first answer',
      detail: 'Valkama will check the Claude Code quota automatically.',
    },
    'quota-poll-ok': {
      title: 'Automatic quota checks',
      answer: 'Working',
      detail: 'Valkama receives quota readings for Claude Code.',
    },
    'quota-poll-rate-limited': {
      title: 'Automatic quota checks',
      answer: 'Paused',
      detail: 'There were too many requests (HTTP 429). Valkama asks again by itself.',
    },
    'quota-poll-refused': {
      title: 'The Claude Code sign-in was refused',
      detail: 'Valkama stopped asking for the quota, and the limits are not updated.',
      fix: 'Sign in again with the command below in Claude Code.',
    },
    'quota-poll-expired': {
      title: 'The Claude Code sign-in has expired',
      detail: 'Valkama cannot ask for the quota, and the limits are not updated.',
      fix: 'Use Claude Code: it renews the sign-in by itself.',
    },
    'quota-poll-no-login': {
      title: 'There is no Claude Code sign-in',
      detail: 'Automatic checks are on, but the quota cannot be read without a sign-in.',
      fix: 'Sign in to Claude Code on this computer or switch the checks off.',
    },
    'quota-poll-failing': {
      title: 'Quota requests fail',
      detail: 'The limits may be out of date. Valkama repeats the requests by itself.',
      fix: 'If the failure lasts, switch the automatic checks off.',
    },
  },
  ru: {
    'quota-statusline-unreadable': {
      title: 'Настройки Claude Code не читаются',
      detail: 'Неизвестно, приходит ли из него квота.',
      fix: 'Исправьте JSON в файле settings.json: Claude Code его тоже не читает.',
    },
    'quota-statusline-off': {
      title: 'Квота из строки состояния',
      answer: 'Не подключена',
      detail: 'Строка состояния Claude Code не запускает valkama statusline.',
      fix: 'Чтобы подключить, укажите команду ниже как команду строки состояния в настройках Claude Code.',
    },
    'quota-statusline-silent': {
      title: 'Квота из строки состояния не приходит',
      detail: 'Показаний не было {days} дн., поэтому лимиты могут быть устаревшими.',
      fix: 'Поработайте в Claude Code в терминале: в расширении VS Code строки состояния нет.',
    },
    'quota-statusline-idle': {
      title: 'Квота из строки состояния',
      answer: 'Приходит из другого источника',
      detail:
        'Квота приходит из другого источника, данные не теряются. Строка состояния Claude Code запускает valkama statusline, но работает только в терминальных сессиях, не в расширении VS Code; за последние {days} дн. показаний от неё не было.',
    },
    'quota-statusline-working': {
      title: 'Квота из строки состояния',
      answer: 'Приходит',
      detail:
        'Строка состояния Claude Code запускает valkama statusline, и за последние {days} дн. её показание дошло до хранилища.',
    },
    'quota-mod-unreadable': {
      title: 'Настройки мода Claude Code не читаются',
      detail: 'Неизвестно, приходит ли из него квота.',
      fix: 'Исправьте JSON в файле, который назван в технических деталях.',
    },
    'quota-mod-off': {
      title: 'Квота из мода Claude Code',
      answer: 'Не подключена',
      detail:
        'Мод valkama-quota не установлен или выключен. Он читает квоту в каждой сессии, в том числе в расширении VS Code.',
      fix: 'Чтобы подключить, выполните команду ниже в Claude Code в терминале.',
    },
    'quota-mod-silent': {
      title: 'Квота из мода Claude Code не приходит',
      detail:
        'Мод включён, но показаний не было {days} дн., поэтому лимиты могут быть устаревшими.',
      fix: 'Выполните команду ниже и поработайте в сессии Claude Code.',
    },
    'quota-mod-working': {
      title: 'Квота из мода Claude Code',
      answer: 'Приходит',
      detail:
        'Мод Valkama для Claude Code включён, и за последние {days} дн. его показание дошло до хранилища.',
    },
    'quota-poll-unreadable': {
      title: 'Настройка проверки квоты не читается',
      detail: 'Неизвестно, запрашивает ли Valkama квоту сама.',
      fix: 'Откройте базу текущей сборкой Valkama и проверьте снова.',
    },
    'quota-poll-off': {
      title: 'Автопроверка квоты',
      answer: 'Выключена',
      detail:
        'Valkama не запрашивает квоту Claude Code сама. Включить проверку можно на вкладке «Аккаунты и квота».',
    },
    'quota-poll-not-running': {
      title: 'Автопроверка квоты остановлена',
      detail:
        'Она включена, но сервер квоту не запрашивает, поэтому лимиты могут быть устаревшими.',
      fix: 'Запустите сервер командой ниже.',
    },
    'quota-poll-waiting': {
      title: 'Автопроверка квоты',
      answer: 'Ждёт первого ответа',
      detail: 'Valkama проверит квоту Claude Code автоматически.',
    },
    'quota-poll-ok': {
      title: 'Автопроверка квоты',
      answer: 'Работает',
      detail: 'Valkama получает данные о квоте Claude Code.',
    },
    'quota-poll-rate-limited': {
      title: 'Автопроверка квоты',
      answer: 'На паузе',
      detail: 'Запросов было слишком много (HTTP 429). Valkama повторит сама.',
    },
    'quota-poll-refused': {
      title: 'Claude Code не принял вход',
      detail: 'Valkama перестала запрашивать квоту, лимиты не обновляются.',
      fix: 'Войдите заново командой ниже в Claude Code.',
    },
    'quota-poll-expired': {
      title: 'Вход в Claude Code истёк',
      detail: 'Valkama не может запросить квоту, лимиты не обновляются.',
      fix: 'Поработайте в Claude Code: он обновит вход сам.',
    },
    'quota-poll-no-login': {
      title: 'Нет входа в Claude Code',
      detail: 'Автопроверка включена, но узнать квоту без входа нельзя.',
      fix: 'Войдите в Claude Code на этом компьютере или выключите автопроверку.',
    },
    'quota-poll-failing': {
      title: 'Запросы квоты не удаются',
      detail: 'Лимиты могут быть устаревшими. Valkama повторяет запросы сама.',
      fix: 'Если сбой не проходит, выключите автопроверку.',
    },
  },
}
