/*
 * What `doctor` says about the installed desktop app -- whether it packs the desktop
 * sources of the release the launcher pins -- by presentation code, in both languages.
 */

export const doctorDesktopMessages = {
  en: {
    'desktop-app-absent': {
      title: 'Desktop app',
      answer: 'Not installed',
      detail: 'Valkama opens in the browser.',
    },
    'desktop-app-current': {
      title: 'Desktop app',
      answer: 'Matches the server',
      detail: 'It packs the desktop sources of release {revision}.',
    },
    'desktop-app-differs': {
      title: 'The desktop app and the server are different versions',
      detail:
        'Files in the app that differ from the server release {revision}: {count}. Some features may not work.',
      fix: 'Install the app of that release: run the command below in a checkout of it, or use its installer.',
    },
    'desktop-app-unreadable': {
      title: 'The desktop app could not be compared with the server',
      detail: 'Whether it is of the same version as release {revision} is unknown.',
      fix: 'Install the desktop app again.',
    },
    'desktop-app-no-release': {
      title: 'The version of the desktop app was not checked',
      detail:
        'Valkama does not run from an installed release, so there is nothing to compare the app with.',
      fix: 'Install a release with the command below.',
    },
  },
  ru: {
    'desktop-app-absent': {
      title: 'Приложение',
      answer: 'Не установлено',
      detail: 'Valkama открывается в браузере.',
    },
    'desktop-app-current': {
      title: 'Приложение',
      answer: 'Совпадает с сервером',
      detail: 'Оно собрано из исходников desktop релиза {revision}.',
    },
    'desktop-app-differs': {
      title: 'Приложение и сервер разных версий',
      detail:
        'От релиза сервера {revision} в приложении отличаются файлы: {count}. Часть возможностей может не работать.',
      fix: 'Установите приложение этого релиза: выполните команду ниже в копии репозитория или запустите установщик.',
    },
    'desktop-app-unreadable': {
      title: 'Приложение не удалось сверить с сервером',
      detail: 'Неизвестно, той ли оно версии, что релиз {revision}.',
      fix: 'Установите приложение заново.',
    },
    'desktop-app-no-release': {
      title: 'Версия приложения не проверена',
      detail: 'Valkama работает не из установленного релиза, поэтому сравнить приложение не с чем.',
      fix: 'Установите релиз командой ниже.',
    },
  },
}
