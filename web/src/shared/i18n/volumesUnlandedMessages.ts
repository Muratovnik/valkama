/*
 * The words of the closed cards whose code is not on the main branch: their number on the Volumes
 * page, their list, and what could not be compared.
 */

export const volumesUnlandedMessages = {
  en: {
    number: 'Closed in 30\u{A0}days, code not merged',
    window:
      'Closed in the last 30\u{A0}days, and over a day ago; the list also holds those closed earlier',
    show: 'Show the closed cards whose code is not merged',
    hide: 'Hide the closed cards whose code is not merged',
    reading: 'Comparing commits with the main branch…',
    unknown: 'The commits of the closed cards could not be compared.',
    label: 'Closed cards whose code is not merged',
    recent: 'Closed in the last 30\u{A0}days',
    older: 'Closed earlier: {count}',
    olderLabel: 'Closed earlier',
    olderBelow: 'The cards closed earlier are below.',
    means:
      'Closed over a day ago, and the main branch still lacks their changes. A card leaves the list once its code is merged.',
    count: 'Last 30\u{A0}days: {count} card. | Last 30\u{A0}days: {count} cards.',
    most: 'The {count} closed last of {total} are shown.',
    card: 'Card',
    commit: 'Commit',
    branch: 'Branch',
    open: 'Open {reference}',
    closed: 'closed {time}',
    noSubject: 'no subject',
    noBranch: 'on no branch',
    moreBranches: 'and {count} more',
    empty: 'All compared code is merged',
    emptyRecent: 'All compared code of the last 30\u{A0}days is merged',
    failed: 'Could not compare the commits of the closed cards.',
    unchecked: {
      label: 'Could not be compared, among all closed cards',
      gone: '{count} card: its commit is no longer in the repository. | {count} cards: their commits are no longer in the repository.',
      no_repository:
        '{count} card: its project has no repository on this computer. | {count} cards: their projects have no repository on this computer.',
      no_main_branch:
        '{count} card: its repository names no main branch. | {count} cards: their repositories name no main branch.',
      unreadable:
        '{count} card: Git could not read its repository. | {count} cards: Git could not read their repositories.',
      no_change:
        '{count} card: it holds only a merge, an empty commit or generated files. | {count} cards: they hold only merges, empty commits or generated files.',
    },
  },
  ru: {
    number: 'Закрыты за 30\u{A0}дней, код не слит',
    window:
      'Закрыты за последние 30\u{A0}дней и больше суток назад; в списке есть и закрытые раньше',
    show: 'Показать закрытые карточки, чей код не слит',
    hide: 'Скрыть закрытые карточки, чей код не слит',
    reading: 'Коммиты сверяются с основной веткой…',
    unknown: 'Не удалось сверить коммиты закрытых карточек.',
    label: 'Закрытые карточки, чей код не слит',
    recent: 'Закрыты за последние 30\u{A0}дней',
    older: 'Закрыты раньше: {count}',
    olderLabel: 'Закрыты раньше',
    olderBelow: 'Карточки, закрытые раньше, — ниже.',
    means:
      'Закрыты больше суток назад, а их изменений всё ещё нет в основной ветке. Карточка уйдёт из списка, когда её код будет слит.',
    count:
      'За последние 30\u{A0}дней: {count} карточка. | За последние 30\u{A0}дней: {count} карточки. | За последние 30\u{A0}дней: {count} карточек.',
    most: 'Показаны {count} закрытых последними из {total}.',
    card: 'Карточка',
    commit: 'Коммит',
    branch: 'Ветка',
    open: 'Открыть {reference}',
    closed: 'закрыта {time}',
    noSubject: 'без заголовка',
    noBranch: 'ни на одной ветке',
    moreBranches: 'и ещё {count}',
    empty: 'Весь сверенный код слит',
    emptyRecent: 'За последние 30\u{A0}дней весь сверенный код слит',
    failed: 'Не удалось сверить коммиты закрытых карточек.',
    unchecked: {
      label: 'Не удалось сверить среди всех закрытых карточек',
      gone: '{count} карточка: её коммита больше нет в репозитории. | {count} карточки: их коммитов больше нет в репозитории. | {count} карточек: их коммитов больше нет в репозитории.',
      no_repository:
        '{count} карточка: у её проекта нет репозитория на этом компьютере. | {count} карточки: у их проектов нет репозитория на этом компьютере. | {count} карточек: у их проектов нет репозитория на этом компьютере.',
      no_main_branch:
        '{count} карточка: её репозиторий не называет основную ветку. | {count} карточки: их репозитории не называют основную ветку. | {count} карточек: их репозитории не называют основную ветку.',
      unreadable:
        '{count} карточка: Git не смог прочитать её репозиторий. | {count} карточки: Git не смог прочитать их репозитории. | {count} карточек: Git не смог прочитать их репозитории.',
      no_change:
        '{count} карточка: в её коммитах только слияния, пустые правки или сгенерированные файлы. | {count} карточки: в их коммитах только слияния, пустые правки или сгенерированные файлы. | {count} карточек: в их коммитах только слияния, пустые правки или сгенерированные файлы.',
    },
  },
}
