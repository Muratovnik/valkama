/*
 * What `doctor` says about the subscription quota's sources -- Claude Code's status line,
 * Valkama's Claude Code mod and the poll of the usage endpoint -- by presentation code, in
 * both languages. `tests/serverFixtures.test.ts` holds this list to the codes the server
 * names.
 */

export const doctorQuotaMessages = {
  en: {
    'quota-statusline-unreadable': {
      title: 'Status line settings cannot be read',
      detail:
        "Claude Code's settings.json cannot be read, so it is unknown whether the status line feeds the quota.",
      fix: 'Make the file valid JSON; Claude Code cannot read it as it is either.',
    },
    'quota-statusline-off': {
      title: 'Status line does not feed the quota',
      detail:
        "Claude Code's status line does not run valkama statusline, so no quota is read from it. Sessions under WSL or another CLAUDE_CONFIG_DIR are not checked.",
      fix: "Make valkama statusline the status line command in Claude Code's settings. A status line command you already have keeps showing when it is passed with --previous.",
    },
    'quota-statusline-silent': {
      title: 'Status line sends no quota',
      detail:
        "valkama statusline is Claude Code's status line, but no reading from it reached the store in the last {days} days. Claude Code runs the status line only in terminal sessions, not in the VS Code extension, and reports the quota only for a subscription account, after a session's first response.",
      fix: 'Work in a Claude Code terminal session. A reading the store could not take waits in the hook spool and arrives with the next hook event.',
    },
    'quota-statusline-working': {
      title: 'Status line quota source',
      detail:
        "Claude Code's status line runs valkama statusline, and a reading from it reached the store in the last {days} days.",
    },
    'quota-mod-unreadable': {
      title: 'Mod settings cannot be read',
      detail:
        "Claude Code's settings or plugin record cannot be read, so it is unknown whether the mod feeds the quota.",
      fix: 'Make the file valid JSON; Claude Code cannot read it as it is either.',
    },
    'quota-mod-off': {
      title: 'The quota mod is off',
      detail:
        "Valkama's Claude Code mod, valkama-quota, is not installed or not enabled for this user, so no quota is read from it. A mod enabled for one project or loaded from a shell is not checked.",
      fix: "Install it at the prompt of a Claude Code terminal session with /plugin install valkama-quota --marketplace Muratovnik/valkama, or enable it if it is installed. It reads the quota in every session, the VS Code extension's too.",
    },
    'quota-mod-silent': {
      title: 'The quota mod sends no quota',
      detail:
        'The mod is enabled, but no reading from it reached the store in the last {days} days. It reads the quota only for a subscription account, after a model response, and hands it over through the managed launcher.',
      fix: 'Run valkama launcher install if the launcher is missing or pins a release from before the mod, then work in a Claude Code session. A reading the store could not take waits in the hook spool.',
    },
    'quota-mod-working': {
      title: 'Mod quota source',
      detail:
        "Valkama's Claude Code mod is enabled, and a reading from it reached the store in the last {days} days.",
    },
    'quota-poll-unreadable': {
      title: 'Quota poll setting cannot be read',
      detail: "The store's quota settings cannot be read, so it is unknown whether the poll is on.",
      fix: 'Open the store once with the current build; it adds the settings table.',
    },
    'quota-poll-off': {
      title: 'Automatic quota checks are off',
      detail:
        'Valkama does not check the Claude Code quota automatically. You can change this in General under Subscription quota.',
    },
    'quota-poll-not-running': {
      title: 'Quota checks have stopped',
      detail: 'Automatic checks are on but the local server is not checking the Claude Code quota.',
      fix: 'Start the local Valkama server with valkama serve to resume checks.',
    },
    'quota-poll-waiting': {
      title: 'Waiting for the first quota check',
      detail: 'Valkama will check the Claude Code quota automatically.',
    },
    'quota-poll-ok': {
      title: 'Quota checks are working',
      detail: 'Valkama receives quota readings for Claude Code.',
    },
    'quota-poll-rate-limited': {
      title: 'Quota checks are paused',
      detail: 'Too many requests for the Claude Code quota (HTTP 429).',
      fix: 'Valkama will retry automatically and wait longer after each refusal.',
    },
    'quota-poll-refused': {
      title: 'Claude Code sign-in was rejected',
      detail: 'Valkama stopped requesting the quota with this sign-in.',
      fix: 'Sign in to Claude Code again with /login. Valkama will retry within a minute.',
    },
    'quota-poll-expired': {
      title: 'Claude Code sign-in has expired',
      detail: 'Valkama needs a current sign-in to check the quota.',
      fix: 'Use Claude Code once to renew the sign-in. Valkama will retry within a minute.',
    },
    'quota-poll-no-login': {
      title: 'No Claude Code sign-in',
      detail: 'Valkama needs a Claude Code sign-in on this machine to check the quota.',
      fix: 'Sign in to Claude Code with /login or turn off automatic checks in General under Subscription quota.',
    },
    'quota-poll-failing': {
      title: 'Quota unavailable',
      detail: 'Valkama could not get a Claude Code quota reading and will retry automatically.',
      fix: 'If this continues, the undocumented API may have changed. You can turn off checks in General under Subscription quota.',
    },
  },
  ru: {
    'quota-statusline-unreadable': {
      title: 'Настройки строки состояния не читаются',
      detail:
        'Файл settings.json Claude Code не читается, поэтому неизвестно, передаёт ли строка состояния квоту.',
      fix: 'Исправьте JSON в файле: в таком виде его не читает и Claude Code.',
    },
    'quota-statusline-off': {
      title: 'Строка состояния не передаёт квоту',
      detail:
        'Строка состояния Claude Code не запускает valkama statusline, поэтому квота из неё не читается. Сессии в WSL или с другим CLAUDE_CONFIG_DIR не проверяются.',
      fix: 'Сделайте valkama statusline командой строки состояния в настройках Claude Code. Уже заданная команда строки состояния продолжит показываться, если передать её через --previous.',
    },
    'quota-statusline-silent': {
      title: 'Строка состояния не присылает квоту',
      detail:
        'Строка состояния Claude Code — это valkama statusline, но за последние {days} дн. ни одно её показание не дошло до хранилища. Claude Code запускает строку состояния только в терминальных сессиях, не в расширении VS Code, и сообщает квоту только для аккаунта с подпиской, после первого ответа в сессии.',
      fix: 'Работайте в терминальной сессии Claude Code. Показание, которое хранилище не смогло принять, ждёт в очереди хуков и придёт со следующим событием хука.',
    },
    'quota-statusline-working': {
      title: 'Строка состояния как источник квоты',
      detail:
        'Строка состояния Claude Code запускает valkama statusline, и за последние {days} дн. её показание дошло до хранилища.',
    },
    'quota-mod-unreadable': {
      title: 'Настройки мода не читаются',
      detail:
        'Настройки Claude Code или его список плагинов не читаются, поэтому неизвестно, передаёт ли мод квоту.',
      fix: 'Исправьте JSON в файле: в таком виде его не читает и Claude Code.',
    },
    'quota-mod-off': {
      title: 'Мод квоты выключен',
      detail:
        'Мод Valkama для Claude Code, valkama-quota, не установлен или не включён для этого пользователя, поэтому квота из него не читается. Мод, включённый для одного проекта или загруженный из оболочки, не проверяется.',
      fix: 'Установите его в терминальной сессии Claude Code командой /plugin install valkama-quota --marketplace Muratovnik/valkama, а если он уже установлен, включите. Мод читает квоту в каждой сессии, в том числе в расширении VS Code.',
    },
    'quota-mod-silent': {
      title: 'Мод не присылает квоту',
      detail:
        'Мод включён, но за последние {days} дн. ни одно его показание не дошло до хранилища. Он читает квоту только для аккаунта с подпиской, после ответа модели, и передаёт её через управляемый лаунчер.',
      fix: 'Выполните valkama launcher install, если лаунчера нет или он закрепляет релиз старше мода, и поработайте в сессии Claude Code. Показание, которое хранилище не смогло принять, ждёт в очереди хуков.',
    },
    'quota-mod-working': {
      title: 'Мод как источник квоты',
      detail:
        'Мод Valkama для Claude Code включён, и за последние {days} дн. его показание дошло до хранилища.',
    },
    'quota-poll-unreadable': {
      title: 'Настройка опроса квоты не читается',
      detail: 'Настройки квоты в хранилище не читаются, поэтому неизвестно, включён ли опрос.',
      fix: 'Один раз откройте хранилище текущей сборкой — она добавит таблицу настроек.',
    },
    'quota-poll-off': {
      title: 'Автопроверка квоты выключена',
      detail:
        'Valkama не проверяет квоту Claude Code автоматически. Настройку можно изменить в разделе «Общие» в группе «Квота подписки».',
    },
    'quota-poll-not-running': {
      title: 'Проверка квоты остановлена',
      detail: 'Автопроверка включена, но локальный сервер не запрашивает квоту Claude Code.',
      fix: 'Чтобы возобновить проверку, запустите локальный сервер командой valkama serve.',
    },
    'quota-poll-waiting': {
      title: 'Ожидание первой проверки квоты',
      detail: 'Valkama проверит квоту Claude Code автоматически.',
    },
    'quota-poll-ok': {
      title: 'Проверка квоты работает',
      detail: 'Valkama получает данные о квоте Claude Code.',
    },
    'quota-poll-rate-limited': {
      title: 'Проверка квоты приостановлена',
      detail: 'Слишком много запросов квоты Claude Code (HTTP 429).',
      fix: 'Valkama повторит запрос автоматически. После каждого отказа пауза увеличивается.',
    },
    'quota-poll-refused': {
      title: 'Сервис отклонил вход в Claude Code',
      detail: 'Valkama перестала запрашивать квоту с этими данными для входа.',
      fix: 'Войдите в Claude Code заново командой /login. Valkama повторит запрос в течение минуты.',
    },
    'quota-poll-expired': {
      title: 'Вход в Claude Code истёк',
      detail: 'Для проверки квоты нужно обновить вход в Claude Code.',
      fix: 'Воспользуйтесь Claude Code, чтобы обновить вход. Valkama повторит запрос в течение минуты.',
    },
    'quota-poll-no-login': {
      title: 'Нужно войти в Claude Code',
      detail: 'Чтобы проверить квоту, Valkama использует вход в Claude Code на этом компьютере.',
      fix: 'Войдите в Claude Code командой /login или выключите автопроверку в разделе «Общие» в группе «Квота подписки».',
    },
    'quota-poll-failing': {
      title: 'Квота недоступна',
      detail: 'Valkama не получила данные о квоте Claude Code и повторит запрос автоматически.',
      fix: 'Если сбой повторяется, возможно, изменился недокументированный API. Автопроверку можно выключить в разделе «Общие» в группе «Квота подписки».',
    },
  },
}
