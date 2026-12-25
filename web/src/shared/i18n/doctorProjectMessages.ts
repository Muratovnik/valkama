/*
 * What `doctor` says about the project registry, its folders and the store each planning
 * binding names -- by presentation code, in both languages.
 */

export const doctorProjectMessages = {
  en: {
    'registry-available': {
      title: 'Project list',
      answer: 'Readable',
      detail: '{count} projects are registered.',
    },
    'registry-absent': {
      title: 'Projects',
      answer: 'None yet',
      detail: 'No project is registered. The first one you add creates the list.',
      fix: 'Create a space on the board and add a project folder to it.',
    },
    'registry-unavailable': {
      title: 'The project list cannot be read',
      detail: 'The documents, commits and tasks of the projects may be unavailable.',
      fix: 'Run the command below: it says what is wrong.',
    },
    'project-roots-available': {
      title: 'Project folders',
      answer: 'In place',
      detail: 'Every mapped project folder exists.',
    },
    'project-roots-missing': {
      title: 'Project folders were not found',
      detail: 'Not found: {projects}. The documents and commits of these projects are unavailable.',
      fix: 'Set the new folder of the project in canonical_root of the project list.',
    },
    'knowledge-roots-available': {
      title: 'Document folders',
      answer: 'In place',
      detail: 'A {directory} folder is available for every project.',
    },
    'knowledge-roots-missing': {
      title: 'Document folders',
      answer: 'Not in every project',
      detail: 'No {directory} folder in: {projects}. Document search finds nothing there.',
      fix: 'Create the folder if you want to search the documents of these projects.',
    },
    'planning-stores-available': {
      title: 'Databases of the spaces',
      answer: 'Attached',
      detail: 'Every planning binding names the main store or an attached store.',
    },
    'planning-stores-foreign': {
      title: 'The database with a project’s tasks is not attached',
      detail: 'Bindings to it: {count} — {bindings}. The tasks of these projects are not shown.',
      fix: 'Attach the database that holds the space.',
    },
    'planning-stores-unreadable': {
      title: 'An attached database cannot be read',
      detail: 'Unreadable databases: {unreadable}. Tasks may not be shown: {bindings}.',
      fix: 'Restore access to the database file, then check again.',
    },
  },
  ru: {
    'registry-available': {
      title: 'Список проектов',
      answer: 'Прочитан',
      detail: 'Зарегистрировано проектов: {count}.',
    },
    'registry-absent': {
      title: 'Проекты',
      answer: 'Пока нет',
      detail: 'Ни один проект не зарегистрирован. Список появится вместе с первым проектом.',
      fix: 'Создайте пространство на доске и добавьте в него папку проекта.',
    },
    'registry-unavailable': {
      title: 'Список проектов не читается',
      detail: 'Документы, коммиты и задачи проектов могут быть недоступны.',
      fix: 'Выполните команду ниже: она назовёт неисправность.',
    },
    'project-roots-available': {
      title: 'Папки проектов',
      answer: 'На месте',
      detail: 'Все привязанные каталоги существуют.',
    },
    'project-roots-missing': {
      title: 'Папки проектов не найдены',
      detail: 'Не найдены: {projects}. Документы и коммиты этих проектов недоступны.',
      fix: 'Укажите новую папку проекта в поле canonical_root списка проектов.',
    },
    'knowledge-roots-available': {
      title: 'Папки с документами',
      answer: 'На месте',
      detail: 'Папка {directory} есть у каждого проекта.',
    },
    'knowledge-roots-missing': {
      title: 'Папки с документами',
      answer: 'Есть не у всех проектов',
      detail: 'Папки {directory} нет у проектов: {projects}. Поиск по документам их не находит.',
      fix: 'Создайте папку, если хотите искать по документам этих проектов.',
    },
    'planning-stores-available': {
      title: 'Базы пространств',
      answer: 'Подключены',
      detail: 'Каждая привязка пространства называет основное хранилище или подключённое.',
    },
    'planning-stores-foreign': {
      title: 'База с задачами проекта не подключена',
      detail: 'Привязок к ней: {count} — {bindings}. Задачи этих проектов не видны.',
      fix: 'Подключите базу, в которой лежит пространство.',
    },
    'planning-stores-unreadable': {
      title: 'Подключённая база не читается',
      detail: 'Не читается баз: {unreadable}. Задачи могут быть не видны: {bindings}.',
      fix: 'Восстановите доступ к файлу базы и проверьте снова.',
    },
  },
}
