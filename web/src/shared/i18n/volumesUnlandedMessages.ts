/*
 * The words of the closed cards whose code is not on the main branch: their number on the Volumes
 * page, their list, and what could not be compared.
 */

export const volumesUnlandedMessages = {
  en: {
    number: 'Closed, code not merged',
    show: 'Show the closed cards whose code is not merged',
    hide: 'Hide the closed cards whose code is not merged',
    reading: 'Comparing commits with the main branch…',
    unknown: 'The commits of the closed cards could not be compared.',
    label: 'Closed cards whose code is not merged',
    means:
      'Closed over a day ago, and the main branch still lacks their changes. A card leaves the list once its code is merged.',
    count: 'No card | {count} card | {count} cards',
    most: 'The {count} closed last of {total} are shown',
    card: 'Card',
    commit: 'Commit',
    branch: 'Branch',
    open: 'Open {reference}',
    closed: 'closed {time}',
    noSubject: 'no subject',
    noBranch: 'on no branch',
    moreBranches: 'and {count} more',
    empty: 'All compared code is merged',
    failed: 'Could not compare the commits of the closed cards.',
    unchecked: {
      label: 'Could not be compared',
      gone: '{count} card: its commit is no longer in the repository. | {count} cards: their commits are no longer in the repository.',
      no_repository:
        '{count} card: its project has no repository on this computer. | {count} cards: their projects have no repository on this computer.',
      no_main_branch:
        '{count} card: its repository names no main branch. | {count} cards: their repositories name no main branch.',
      unreadable:
        '{count} card: Git could not read its repository. | {count} cards: Git could not read their repositories.',
      no_change:
        '{count} card: it holds only a merge or an empty commit. | {count} cards: they hold only merges or empty commits.',
    },
  },
  ru: {
    number: 'Закрыты, код не слит',
    show: 'Показать закрытые карточки, чей код не слит',
    hide: 'Скрыть закрытые карточки, чей код не слит',
    reading: 'Коммиты сверяются с основной веткой…',
    unknown: 'Не удалось сверить коммиты закрытых карточек.',
    label: 'Закрытые карточки, чей код не слит',
    means:
      'Закрыты больше суток назад, а их изменений всё ещё нет в основной ветке. Карточка уйдёт из списка, когда её код будет слит.',
    count: '{count} карточка | {count} карточки | {count} карточек',
    most: 'Показаны {count} закрытых последними из {total}',
    card: 'Карточка',
    commit: 'Коммит',
    branch: 'Ветка',
    open: 'Открыть {reference}',
    closed: 'закрыта {time}',
    noSubject: 'без заголовка',
    noBranch: 'ни на одной ветке',
    moreBranches: 'и ещё {count}',
    empty: 'Весь сверенный код слит',
    failed: 'Не удалось сверить коммиты закрытых карточек.',
    unchecked: {
      label: 'Не удалось сверить',
      gone: '{count} карточка: её коммита больше нет в репозитории. | {count} карточки: их коммитов больше нет в репозитории. | {count} карточек: их коммитов больше нет в репозитории.',
      no_repository:
        '{count} карточка: у её проекта нет репозитория на этом компьютере. | {count} карточки: у их проектов нет репозитория на этом компьютере. | {count} карточек: у их проектов нет репозитория на этом компьютере.',
      no_main_branch:
        '{count} карточка: её репозиторий не называет основную ветку. | {count} карточки: их репозитории не называют основную ветку. | {count} карточек: их репозитории не называют основную ветку.',
      unreadable:
        '{count} карточка: Git не смог прочитать её репозиторий. | {count} карточки: Git не смог прочитать их репозитории. | {count} карточек: Git не смог прочитать их репозитории.',
      no_change:
        '{count} карточка: к ней прикреплено только слияние или пустой коммит. | {count} карточки: к ним прикреплены только слияния или пустые коммиты. | {count} карточек: к ним прикреплены только слияния или пустые коммиты.',
    },
  },
}
