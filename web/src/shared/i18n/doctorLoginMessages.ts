/*
 * What `doctor` says about what runs for the owner at login -- the listener that keeps
 * links working and the Windows notifications -- by presentation code, in both languages.
 */

export const doctorLoginMessages = {
  en: {
    'alerts-ready': {
      title: 'Windows notifications',
      answer: 'Ready',
      detail: 'The shortcut is there and the helper can be built. Start at login: {autostart}.',
      values: {
        autostart: {
          enabled: 'on',
          disabled: 'off',
          stale: 'out of date',
          foreign: 'held by another program',
          unsupported: 'not available on this system',
          unknown: 'unknown',
        },
      },
    },
    'alerts-no-desktop': {
      title: 'Windows notifications',
      answer: 'Off',
      detail: 'They need the desktop app, which is not installed.',
    },
    'alerts-no-shortcut': {
      title: 'Windows notifications do not arrive',
      detail: 'The Start menu has no Valkama shortcut, so Windows drops them.',
      fix: 'Reinstall the desktop app.',
    },
    'alerts-no-helper': {
      title: 'Windows notifications cannot be shown',
      detail: 'This Windows lacks the components Valkama shows them with.',
      fix: 'Turn on .NET Framework 4 in Windows features.',
    },
    'alerts-switched-off': {
      title: 'Windows notifications',
      answer: 'Off',
      detail: '{switch} is set.',
    },
    'autostart-off': {
      title: 'Start at login',
      answer: 'Off',
      detail: 'A work item link opens only while a server is running.',
    },
    'watch-runner-on': {
      title: 'Watch runner',
      answer: 'On',
      detail: 'Runs scripts for the conditions that wait for one ({scripts}).',
    },
    'watch-runner-stopped': {
      title: 'Watch runner',
      answer: 'Stopped',
      detail: 'Conditions wait for a script, and none runs ({scripts}).',
      fix: 'Valkama starts it by itself. If it stays stopped, the command below says why it ends.',
    },
    'conditions-broken': {
      title: 'Conditions work waits for',
      answer: 'Failing',
      detail: 'Valkama fails to read or carry out what these wait for ({count}): {references}.',
      fix: 'It tries again by itself and tells whoever waits after a day. If the error stays, update Valkama.',
    },
    'autostart-on': {
      title: 'Start at login',
      answer: 'On',
      detail: 'Login holds port {port} until a link is followed.',
    },
    'autostart-stale': {
      title: 'Start at login runs an outdated command',
      detail: 'The server may not start after you sign in, and links to tasks would not open.',
      fix: 'Turn start at login on again with the command below.',
    },
    'autostart-foreign': {
      title: 'Start at login runs a command from elsewhere',
      detail: 'Valkama did not write it, and the server may not start after you sign in.',
      fix: 'If you did not set it, replace it with the command below.',
    },
  },
  ru: {
    'alerts-ready': {
      title: 'Оповещения Windows',
      answer: 'Готовы',
      detail: 'Ярлык на месте, помощник можно собрать. Запуск при входе: {autostart}.',
      values: {
        autostart: {
          enabled: 'включён',
          disabled: 'выключен',
          stale: 'устарел',
          foreign: 'занят другой программой',
          unsupported: 'недоступен в этой системе',
          unknown: 'неизвестно',
        },
      },
    },
    'alerts-no-desktop': {
      title: 'Оповещения Windows',
      answer: 'Выключены',
      detail: 'Им нужно приложение Valkama, а оно не установлено.',
    },
    'alerts-no-shortcut': {
      title: 'Оповещения Windows не приходят',
      detail: 'В меню «Пуск» нет ярлыка Valkama, поэтому Windows их отбрасывает.',
      fix: 'Переустановите приложение.',
    },
    'alerts-no-helper': {
      title: 'Оповещения Windows не показываются',
      detail: 'В этой Windows нет компонентов, которые нужны Valkama для показа.',
      fix: 'Включите .NET Framework 4 в компонентах Windows.',
    },
    'alerts-switched-off': {
      title: 'Оповещения Windows',
      answer: 'Выключены',
      detail: 'Задана переменная {switch}.',
    },
    'autostart-off': {
      title: 'Запуск при входе',
      answer: 'Выключен',
      detail: 'Ссылка на задачу открывается, только пока запущен сервер.',
    },
    'watch-runner-on': {
      title: 'Исполнитель скриптов',
      answer: 'Включён',
      detail: 'Запускает скрипты для условий, которые их ждут ({scripts}).',
    },
    'watch-runner-stopped': {
      title: 'Исполнитель скриптов',
      answer: 'Остановлен',
      detail: 'Условия ждут скриптов, а они не запускаются ({scripts}).',
      fix: 'Valkama запускает его сама. Если он не работает долго, команда ниже покажет причину.',
    },
    'conditions-broken': {
      title: 'Условия, которых ждут задачи',
      answer: 'Сбой',
      detail:
        'Valkama не может проверить или выполнить то, чего ждут задачи ({count}): {references}.',
      fix: 'Она пробует снова сама и через сутки сообщит тому, кто ждёт. Если сбой не проходит, обновите Valkama.',
    },
    'autostart-on': {
      title: 'Запуск при входе',
      answer: 'Включён',
      detail: 'При входе порт {port} занимается и ждёт первого перехода по ссылке.',
    },
    'autostart-stale': {
      title: 'Запуск при входе настроен на старую команду',
      detail: 'После входа в Windows сервер может не запуститься, и ссылки на задачи не откроются.',
      fix: 'Включите запуск при входе заново командой ниже.',
    },
    'autostart-foreign': {
      title: 'Запуск при входе выполняет чужую команду',
      detail: 'Её записала не Valkama: после входа в Windows сервер может не запуститься.',
      fix: 'Если вы её не задавали, замените её командой ниже.',
    },
  },
}
