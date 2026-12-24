/* The copy of the Windows alerts settings, in both languages. */

export const alertMessages = {
  en: {
    alerts: {
      title: 'Windows notifications',
      loadFailed: 'Could not read the notification settings.',
      saveFailed: 'Not saved: {reason}',
      unconfirmed: 'Could not verify the change. {reason} Reopen settings to check.',
      confirmedLanguage: 'Notifications are still in another language: {language}',
      retryLanguage: 'Try the app’s language again',
      enabled: 'Show Valkama notifications',
      enabledHint:
        'Applies to this Valkama installation. Turning notifications off keeps your event choices.',
      // What the switch does not show: where a notification reaches, and what a click on it does.
      enabledDetail:
        'Windows can show notifications for the selected events even when Valkama is closed. Clicking a work item notification opens its card.',
      on: 'On',
      off: 'Off',
      events: 'Events',
      eventsHint:
        'About what agents did and your subscription quota. Your own actions do not notify you.',
      event: {
        question: 'An answer or a decision is needed',
        review: 'A work item is in review',
        launchFailed: 'A launch from Valkama failed',
        quota: 'A subscription quota is running out',
      },
      contentLabel: 'What to show',
      contentHint:
        'The lock screen shows the same. To hide the text there, use Windows: Settings → System → Notifications → Valkama.',
      contentPromptHint: "The question's text stays in the Windows notification history.",
      content: {
        generic: 'Hide item and account names',
        title: 'Item and account',
        prompt: 'Item, account and question',
      },
      example: {
        task: 'Sample question',
        quota: 'Sample quota warning',
        heading: 'Valkama: your answer is needed',
        item: 'DEMO-7 · Update the map',
        question: 'Include the new trail?',
        model: 'Valkama: the week’s Nova quota passed 75%',
        use: '78% used · resets at 18:00',
        account: 'Atlas',
        hint: 'Quota warnings always show usage and reset time. They may also show the model{account}.',
        named: ' and account name',
      },
      readinessLabel: 'Readiness',
      checking: 'Checking…',
      recheck: 'Check again',
      readiness: {
        'ready': { label: 'Ready' },
        'no-shortcut': {
          label: 'No Valkama shortcut',
          detail:
            'Windows shows notifications only for an app with a Start menu shortcut. Install Valkama Desktop.',
        },
        'disabled-for-application': {
          label: 'Windows turned off Valkama notifications',
          detail: 'Turn them on: Settings → System → Notifications → Valkama.',
        },
        'disabled-for-user': {
          label: 'Windows turned off all notifications',
          detail: 'Turn them on: Settings → System → Notifications.',
        },
        'disabled-by-group-policy': {
          label: 'Notifications are off by policy',
          detail:
            'A Windows group policy turned them off. The administrator of this PC can change it.',
        },
        'disabled-by-manifest': {
          label: 'Windows forbids notifications for this app',
          detail: 'Reinstall Valkama Desktop.',
        },
        'switched-off': {
          label: 'Off by an environment variable',
          detail: 'The server runs with VALKAMA_NO_ALERTS. Remove it and restart the server.',
        },
        'unsupported': {
          label: 'Windows only',
          detail: 'The server is not running on Windows, so no notifications will show.',
        },
        'unavailable': { label: 'The check failed' },
        'failed': {
          label: 'The check failed',
          detail: 'Windows gave no reason.',
          answered: 'Windows could not be asked about notifications.',
        },
      },
      testLabel: 'Test',
      testHint: 'Shows a real notification from Valkama.',
      test: 'Send a test notification',
      testSending: 'Sending…',
      testNotStarted: 'The notification did not start. Details are in %TEMP%\\valkama-alerts.log.',
      testSent:
        'Sent to Windows. In Do Not Disturb there is no banner and it goes straight to the notification centre. To get the banner anyway, make Valkama a priority app: Settings → System → Notifications.',
    },
  },
  ru: {
    alerts: {
      title: 'Оповещения Windows',
      loadFailed: 'Не удалось прочитать настройки оповещений.',
      saveFailed: 'Не сохранено: {reason}',
      unconfirmed: 'Не удалось проверить результат. {reason} Откройте настройки заново.',
      confirmedLanguage: 'Язык оповещений остался прежним: {language}',
      retryLanguage: 'Сменить ещё раз',
      enabled: 'Показывать оповещения Valkama',
      enabledHint:
        'Для этой установки Valkama. При выключении оповещений список событий сохранится.',
      enabledDetail:
        'Windows может показывать оповещения о выбранных событиях даже при закрытом окне Valkama. Клик по оповещению о задаче открывает её карточку.',
      on: 'Включено',
      off: 'Выключено',
      events: 'События',
      eventsHint:
        'О том, что сделали агенты, и о квоте подписки. О ваших собственных действиях оповещений нет.',
      event: {
        question: 'Нужен ответ или решение',
        review: 'Задача на проверке',
        launchFailed: 'Запуск из Valkama упал',
        quota: 'Квота подписки на исходе',
      },
      contentLabel: 'Что показывать',
      contentHint:
        'Это же видно на экране блокировки. Скрыть там текст можно в Windows: Параметры → Система → Уведомления → Valkama.',
      contentPromptHint: 'Текст вопроса останется в истории уведомлений Windows.',
      content: {
        generic: 'Без задачи и аккаунта',
        title: 'Задача и аккаунт',
        prompt: 'Задача, аккаунт и вопрос',
      },
      example: {
        task: 'Пример вопроса',
        quota: 'Пример оповещения о квоте',
        heading: 'Valkama: нужен ваш ответ',
        item: 'DEMO-7 · Обновить карту',
        question: 'Добавить новую тропу?',
        model: 'Valkama: недельная квота Nova перешла 75%',
        use: 'Израсходовано 78% · обновится в 18:00',
        account: 'Атлас',
        hint: 'В оповещении о квоте всегда видны расход и время обновления. Иногда Windows также покажет модель{account}.',
        named: ' и имя аккаунта',
      },
      readinessLabel: 'Готовность',
      checking: 'Проверяем…',
      recheck: 'Проверить снова',
      readiness: {
        'ready': { label: 'Готово' },
        'no-shortcut': {
          label: 'Нет ярлыка Valkama',
          detail:
            'Windows показывает оповещения только приложению с ярлыком в меню «Пуск». Установите Valkama Desktop.',
        },
        'disabled-for-application': {
          label: 'Windows отключила оповещения Valkama',
          detail: 'Включите их: Параметры → Система → Уведомления → Valkama.',
        },
        'disabled-for-user': {
          label: 'Windows отключила все оповещения',
          detail: 'Включите их: Параметры → Система → Уведомления.',
        },
        'disabled-by-group-policy': {
          label: 'Оповещения отключены политикой',
          detail: 'Их отключила групповая политика Windows. Её меняет администратор компьютера.',
        },
        'disabled-by-manifest': {
          label: 'Windows запретила оповещения приложению',
          detail: 'Переустановите Valkama Desktop.',
        },
        'switched-off': {
          label: 'Отключено переменной окружения',
          detail: 'Сервер запущен с VALKAMA_NO_ALERTS. Уберите её и перезапустите сервер.',
        },
        'unsupported': {
          label: 'Только для Windows',
          detail: 'Сервер работает не в Windows, поэтому оповещений не будет.',
        },
        'unavailable': { label: 'Проверка не удалась' },
        'failed': {
          label: 'Проверка не удалась',
          detail: 'Windows не сообщила причину.',
          answered: 'Не удалось узнать у Windows об оповещениях.',
        },
      },
      testLabel: 'Проверка',
      testHint: 'Покажет настоящее оповещение от имени Valkama.',
      test: 'Отправить проверочное',
      testSending: 'Отправляем…',
      testNotStarted: 'Оповещение не запустилось. Подробности — в %TEMP%\\valkama-alerts.log.',
      testSent:
        'Отправлено в Windows. В режиме «Не беспокоить» баннера не будет, запись сразу ляжет в центр уведомлений. Чтобы баннер приходил и тогда, сделайте Valkama приоритетным приложением: Параметры → Система → Уведомления.',
    },
  },
}
