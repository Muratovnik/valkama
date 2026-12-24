/*
 * What `doctor` says about what runs for the owner at login -- the listener that keeps
 * links working and the Windows notifications -- by presentation code, in both languages.
 */

export const doctorLoginMessages = {
  en: {
    'alerts-ready': {
      title: 'Windows notifications — Ready',
      detail: 'The shortcut is there and the helper can be built. Listener at login: {autostart}.',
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
      title: 'Windows notifications — Off',
      detail: 'They need the desktop app, which is not installed.',
    },
    'alerts-no-shortcut': {
      title: 'Windows notifications — Dropped',
      detail: 'The Start menu has no Valkama shortcut.',
      fix: 'Reinstall the desktop app.',
    },
    'alerts-no-helper': {
      title: 'Windows notifications — Cannot be shown',
      detail: 'This Windows lacks the .NET Framework 4 compiler or the WinRT metadata.',
      fix: 'Turn on .NET Framework 4 in Windows features.',
    },
    'alerts-switched-off': {
      title: 'Windows notifications — Off',
      detail: '{switch} is set.',
    },
    'autostart-off': {
      title: 'Listener at login — Off',
      detail: 'A work item link opens only while a server is running.',
    },
    'watch-runner-on': {
      title: 'Watch runner — On',
      detail: 'Runs the approved scripts of watches ({scripts}).',
    },
    'watch-runner-stopped': {
      title: 'Watch runner — Stopped',
      detail: 'The approved scripts of watches ({scripts}) do not run.',
      fix: 'Run `valkama launcher watch-runner enable` to start it now and at every login.',
    },
    'autostart-on': {
      title: 'Listener at login — On',
      detail: 'Login holds port {port} until a link is followed.',
    },
    'autostart-stale': {
      title: 'Listener at login — Out of date',
      detail: 'The autostart value runs another command than this launcher would write.',
      fix: 'Turn autostart on again with the command below.',
    },
    'autostart-foreign': {
      title: 'Listener at login — Held by another program',
      detail: 'The Valkama autostart value runs a command this launcher did not write.',
      fix: 'Check what that command starts. The command below replaces it.',
    },
  },
  ru: {
    'alerts-ready': {
      title: 'Оповещения Windows — Готовы',
      detail: 'Ярлык на месте, помощник можно собрать. Слушатель при входе: {autostart}.',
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
      title: 'Оповещения Windows — Выключены',
      detail: 'Им нужно приложение Valkama, а оно не установлено.',
    },
    'alerts-no-shortcut': {
      title: 'Оповещения Windows — Отбрасываются',
      detail: 'В меню «Пуск» нет ярлыка Valkama.',
      fix: 'Переустановите приложение.',
    },
    'alerts-no-helper': {
      title: 'Оповещения Windows — Не показываются',
      detail: 'В этой Windows нет компилятора .NET Framework 4 или метаданных WinRT.',
      fix: 'Включите .NET Framework 4 в компонентах Windows.',
    },
    'alerts-switched-off': {
      title: 'Оповещения Windows — Выключены',
      detail: 'Задана переменная {switch}.',
    },
    'autostart-off': {
      title: 'Слушатель при входе — Выключен',
      detail: 'Ссылка на задачу открывается, только пока запущен сервер.',
    },
    'watch-runner-on': {
      title: 'Исполнитель скриптов — Включён',
      detail: 'Запускает одобренные скрипты наблюдателей ({scripts}).',
    },
    'watch-runner-stopped': {
      title: 'Исполнитель скриптов — Остановлен',
      detail: 'Одобренные скрипты наблюдателей ({scripts}) не запускаются.',
      fix: 'Выполните `valkama launcher watch-runner enable`: исполнитель запустится сейчас и при каждом входе.',
    },
    'autostart-on': {
      title: 'Слушатель при входе — Включён',
      detail: 'При входе порт {port} занимается и ждёт первого перехода по ссылке.',
    },
    'autostart-stale': {
      title: 'Слушатель при входе — Устарел',
      detail: 'Значение автозагрузки запускает не ту команду, которую записал бы лаунчер.',
      fix: 'Включите автозагрузку заново командой ниже.',
    },
    'autostart-foreign': {
      title: 'Слушатель при входе — Занят другой программой',
      detail: 'Значение автозагрузки Valkama запускает команду, которую этот лаунчер не писал.',
      fix: 'Проверьте, что она запускает. Команда ниже заменит её.',
    },
  },
}
