/* The words of the shell's scope: the choice of a space and a project, and every space. */

export const shellScopeMessages = {
  en: {
    scope: {
      label: 'Space',
      choices: 'Space and project',
      global: 'All spaces',
      globalShort: 'All',
      mainStore: 'Spaces in the main store',
      project: 'Project',
      allProjects: 'All projects',
      searchSpaces: 'Find a space',
      searchProjects: 'Find a project',
      inSpace: 'In {key}',
      externalFilter: 'In {key} · from {source}',
      externalUnknown: 'In {key} · external project',
      fromSpace: 'From {key}',
      spaceMissing: 'Not found',
      primaryReport: 'This report only covers the main store. Choose a space in that store.',
      volumesAttached:
        'This space is in an attached store. Choose All spaces to include its counts and questions, or a space in the main store for a separate report.',
      reportSourceMissing: 'Could not verify the source of this report. Refresh the page.',
      reportSpaceMissing: 'This space is unavailable. Choose a space in the main store.',
      otherSpace: 'A project of another space',
      otherSpaces: 'From other spaces',
      retired: 'An address that names a project no longer opens: work is chosen by its space now.',
      choose: 'Choose a space',
    },
    planning: {
      noSpaces: 'No spaces yet.',
      registryUnavailable:
        'The project list could not be read. Open Settings to check the installation.',
      spaceMissing: 'Space {space} was not found. Choose a space below.',
      otherSpace: 'This address names work outside the space it opens.',
      open: 'Open space',
    },
  },
  ru: {
    scope: {
      label: 'Пространство',
      choices: 'Пространство и проект',
      global: 'Все пространства',
      globalShort: 'Все',
      mainStore: 'Пространства основного хранилища',
      project: 'Проект',
      allProjects: 'Все проекты',
      searchSpaces: 'Найти пространство',
      searchProjects: 'Найти проект',
      inSpace: 'В {key}',
      externalFilter: 'В {key} · из {source}',
      externalUnknown: 'В {key} · внешний проект',
      fromSpace: 'Из {key}',
      spaceMissing: 'Не найдено',
      primaryReport:
        'В отчёт входят только данные основного хранилища. Выберите пространство из него.',
      volumesAttached:
        'Это пространство из подключённого хранилища. Его карточки и вопросы входят в общие счётчики в разделе «Все пространства». Для отдельного отчёта выберите пространство из основного хранилища.',
      reportSourceMissing: 'Не удалось проверить источник данных отчёта. Обновите страницу.',
      reportSpaceMissing: 'Пространство недоступно. Выберите пространство из основного хранилища.',
      otherSpace: 'Проект другого пространства',
      otherSpaces: 'Из других пространств',
      retired: 'Адрес с проектом больше не открывается: работу теперь выбирают по пространству.',
      choose: 'Выбрать пространство',
    },
    planning: {
      noSpaces: 'Пространств пока нет.',
      registryUnavailable:
        'Список проектов не прочитан. Откройте «Настройки», чтобы проверить установку.',
      spaceMissing: 'Пространство {space} не найдено. Выберите пространство ниже.',
      otherSpace: 'Адрес называет работу вне пространства, которое открывает.',
      open: 'Открыть пространство',
    },
  },
}
