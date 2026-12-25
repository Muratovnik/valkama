/*
 * The words of the closed cards whose code is not on the main branch: their number on the Volumes
 * page, their list, the open cards whose code is there, and what could not be compared.
 */

export const volumesUnlandedMessages = {
  en: {
    number: 'Closed, code not merged',
    window:
      'Closed in the last 30\u{A0}days, and over a day ago; the list also holds those closed earlier',
    show: 'Show the tasks that disagree with their code',
    hide: 'Hide the tasks that disagree with their code',
    reading: 'Comparing commits with the main branch…',
    unknown: 'The commits of the closed tasks could not be compared.',
    label: 'Tasks that disagree with their code',
    recent: 'Closed in the last 30\u{A0}days',
    older: 'Closed earlier: {count}',
    olderLabel: 'Closed earlier',
    olderBelow: 'The tasks closed earlier are below.',
    means:
      'Closed over a day ago, and the main branch still lacks their changes. A task leaves the list once its code is merged.',
    count: 'Last 30\u{A0}days: {count} task. | Last 30\u{A0}days: {count} tasks.',
    most: 'The {count} closed last of {total} are shown.',
    card: 'Task',
    commit: 'Commit',
    branch: 'Branch',
    open: 'Open {reference}',
    closed: 'closed {time}',
    noSubject: 'no subject',
    noBranch: 'on no branch',
    moreBranches: 'and {count} more',
    empty: 'All compared code is merged',
    emptyRecent: 'All compared code of the last 30\u{A0}days is merged',
    failed: 'Could not compare the commits of the closed tasks.',
    stillOpen: {
      under: 'Open, code merged: {count}',
      hint: 'Under it, the open tasks with nothing left to do whose code is already merged',
      count: 'Open, though the code is merged: {count}',
      label: 'Open tasks whose code is merged',
      means:
        'Every commit is on the main branch, no condition is left and nobody has touched the task for three days. Check it and close it, or write down what is left.',
      most: 'The {count} untouched the longest of {total} are shown.',
      touched: 'untouched since {time}',
    },
    unchecked: {
      label: 'Could not be compared, among all closed tasks',
      gone: '{count} task: its commit is no longer in the repository. | {count} tasks: their commits are no longer in the repository.',
      no_repository:
        '{count} task: its project has no repository on this computer. | {count} tasks: their projects have no repository on this computer.',
      no_main_branch:
        '{count} task: its repository names no main branch. | {count} tasks: their repositories name no main branch.',
      unreadable:
        '{count} task: Git could not read its repository. | {count} tasks: Git could not read their repositories.',
      no_change:
        '{count} task: it holds only a merge, an empty commit or generated files. | {count} tasks: they hold only merges, empty commits or generated files.',
    },
  },
  ru: {
    number: 'Закрыты, код не слит',
    window:
      'Закрыты за последние 30\u{A0}дней и больше суток назад; в списке есть и закрытые раньше',
    show: 'Показать задачи, которые расходятся со своим кодом',
    hide: 'Скрыть задачи, которые расходятся со своим кодом',
    reading: 'Коммиты сверяются с основной веткой…',
    unknown: 'Не удалось сверить коммиты закрытых задач.',
    label: 'Задачи, которые расходятся со своим кодом',
    recent: 'Закрыты за последние 30\u{A0}дней',
    older: 'Закрыты раньше: {count}',
    olderLabel: 'Закрыты раньше',
    olderBelow: 'Задачи, закрытые раньше, — ниже.',
    means:
      'Закрыты больше суток назад, а их изменений всё ещё нет в основной ветке. Задача уйдёт из списка, когда её код будет слит.',
    count:
      'За последние 30\u{A0}дней: {count} задача. | За последние 30\u{A0}дней: {count} задачи. | За последние 30\u{A0}дней: {count} задач.',
    most: 'Показаны {count} закрытых последними из {total}.',
    card: 'Задача',
    commit: 'Коммит',
    branch: 'Ветка',
    open: 'Открыть {reference}',
    closed: 'закрыта {time}',
    noSubject: 'без заголовка',
    noBranch: 'ни на одной ветке',
    moreBranches: 'и ещё {count}',
    empty: 'Весь сверенный код слит',
    emptyRecent: 'За последние 30\u{A0}дней весь сверенный код слит',
    failed: 'Не удалось сверить коммиты закрытых задач.',
    stillOpen: {
      under: 'Открыты, код слит: {count}',
      hint: 'Ниже числа — открытые задачи, где делать больше нечего, а код уже слит',
      count: 'Открыты, хотя код слит: {count}',
      label: 'Открытые задачи, чей код слит',
      means:
        'Все коммиты в основной ветке, невыполненных условий нет, и задачу не трогали три дня. Проверьте её и закройте или запишите, что осталось.',
      most: 'Показаны {count} из {total}, которые не трогали дольше всего.',
      touched: 'не трогали с {time}',
    },
    unchecked: {
      label: 'Не удалось сверить среди всех закрытых задач',
      gone: '{count} задача: её коммита больше нет в репозитории. | {count} задачи: их коммитов больше нет в репозитории. | {count} задач: их коммитов больше нет в репозитории.',
      no_repository:
        '{count} задача: у её проекта нет репозитория на этом компьютере. | {count} задачи: у их проектов нет репозитория на этом компьютере. | {count} задач: у их проектов нет репозитория на этом компьютере.',
      no_main_branch:
        '{count} задача: её репозиторий не называет основную ветку. | {count} задачи: их репозитории не называют основную ветку. | {count} задач: их репозитории не называют основную ветку.',
      unreadable:
        '{count} задача: Git не смог прочитать её репозиторий. | {count} задачи: Git не смог прочитать их репозитории. | {count} задач: Git не смог прочитать их репозитории.',
      no_change:
        '{count} задача: в её коммитах только слияния, пустые правки или сгенерированные файлы. | {count} задачи: в их коммитах только слияния, пустые правки или сгенерированные файлы. | {count} задач: в их коммитах только слияния, пустые правки или сгенерированные файлы.',
    },
  },
}
