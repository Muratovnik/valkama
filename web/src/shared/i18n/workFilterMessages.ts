/**
 * The Work filter: the field and its menu, the panel of every filter as chips, and
 * the counts that answer it.
 *
 * The counts answer the filter instead of describing the population: «319
 * открытых из 1267» with nothing picked, «42 из 319 открытых» once something
 * is.
 *
 * «Из 319 открытых» takes its form from the open count, so what matched is
 * `{matched}`, never `{count}`: vue-i18n picks the form from a numeric named
 * `count` before the plural argument, and prints the plural argument in place
 * of a `count` of 0 — «319 из 319» for a filter that matched nothing.
 */
export const workFilterMessages = {
  en: {
    filter: {
      label: 'Filter work',
      placeholder: 'Search by reference or title',
      // Where the field is too narrow for the whole hint, a phone's bar.
      placeholderSearch: 'Search',
      placeholderShort: 'Filter',
      clearText: 'Clear the text',
      narrowed: 'Project: {project}',
      leaveProject: 'Show the whole space, not only the project {project}',
      menuLabel: 'Facets to filter by',
      facets: 'Filter by',
      back: '{facet}: back to the facets',
      everywhere: {
        group: 'All projects',
        row: 'Search for “{text}” in all projects',
      },
      labelsMatch: {
        all: {
          text: 'all',
          name: 'With all the labels',
          title: 'Work that carries every label picked',
          join: 'and',
        },
        any: {
          text: 'any',
          name: 'With any of the labels',
          title: 'Work that carries at least one of the labels picked',
        },
      },
      // The filters ready-made, over «Filter by»: a condition is a point of a card's acceptance.
      conditions: 'Filters',
      pending: 'Unapplied filters',
      dismiss: 'Close and keep draft',
      conditionsOn: 'Filters, {count} on',
      quick: 'Quick filters',
      // «Closed in a period»: its periods in the menu and its days' fields.
      period: 'Period',
      none: 'Any time',
      apply: 'Apply',
      cancel: 'Cancel',
      searchFor: 'Search · {name}',
      noMatches: 'No matching values',
      more: 'Show more',
      pressExclude: 'Press again to exclude',
      pressOut: 'Press again to take it out',
      names: {
        goal: 'Name of the goal',
        holder: 'Name of the assignee',
        labels: 'Name of the label',
        project: 'Name of the project',
        stage: 'Name of the stage',
      },
      event: 'Date event',
      created: 'Created',
      createdCount: 'Created {count}',
      closedCount: 'Closed {count}',
      closed: 'Closed',
      createdIn: {
        from: 'Created from',
        to: 'Created to',
      },
      closedIn: {
        name: 'Closed in a period',
        today: 'Today',
        week: 'This week',
        weeks4: 'Past 4 weeks',
        custom: 'Days of my own',
        from: 'Closed from',
        to: 'Closed to',
        reversed: 'The last day comes before the first.',
      },
      tokens: 'Picked facets',
      facet: {
        category: 'State',
        kind: 'Kind',
        priority: 'Priority',
        labels: 'Label',
        holder: 'Assignee',
        project: 'Project',
        goal: 'Goal or stage',
      },
      noProject: 'No project',
      excluded: '{value}, excluded',
      remove: 'Remove from filter: {name}',
      open: '{open} open of {total}',
      matched: '{matched} of {open} open',
      triaged: '{matched} in triage, {fresh} of them new',
      triagedNew: '{fresh} new of {total} in triage',
      closedToo: '{closed} closed',
      elsewhere: 'and {count} from other spaces',
      reset: 'Reset',
      incomplete: 'The filter is too long for the address: a reload keeps only part of it.',
      empty: 'No tasks match these filters',
      resetAll: 'Reset filters',
    },
  },
  ru: {
    filter: {
      label: 'Фильтр работы',
      placeholder: 'Поиск по номеру или названию',
      placeholderSearch: 'Поиск',
      placeholderShort: 'Фильтр',
      clearText: 'Очистить текст',
      narrowed: 'Проект: {project}',
      leaveProject: 'Показать всё пространство, а не только проект {project}',
      menuLabel: 'Признаки для фильтра',
      facets: 'Фильтр по признаку',
      back: '{facet}: назад к признакам',
      everywhere: {
        group: 'Все проекты',
        row: 'Искать «{text}» во всех проектах',
      },
      labelsMatch: {
        all: {
          text: 'все',
          name: 'Со всеми метками',
          title: 'Задачи, на которых есть каждая отмеченная метка',
          join: 'и',
        },
        any: {
          text: 'любая',
          name: 'С любой меткой',
          title: 'Задачи, на которых есть хотя бы одна из отмеченных меток',
        },
      },
      conditions: 'Фильтры',
      pending: 'Есть неприменённые фильтры',
      dismiss: 'Закрыть и сохранить черновик',
      conditionsOn: 'Фильтры, включено: {count}',
      quick: 'Быстрые фильтры',
      period: 'Период',
      none: 'За всё время',
      apply: 'Применить',
      cancel: 'Отмена',
      searchFor: 'Поиск · {name}',
      noMatches: 'Нет подходящих значений',
      more: 'Показать ещё',
      pressExclude: 'Ещё одно нажатие исключит',
      pressOut: 'Ещё одно нажатие снимет выбор',
      names: {
        goal: 'Название цели',
        holder: 'Имя исполнителя',
        labels: 'Название метки',
        project: 'Название проекта',
        stage: 'Название этапа',
      },
      event: 'Событие',
      created: 'Созданы',
      createdCount: 'Создано {count}',
      closedCount: 'Закрыто {count}',
      closed: 'Закрыты',
      createdIn: {
        from: 'Созданы с',
        to: 'Созданы по',
      },
      closedIn: {
        name: 'Закрыто за период',
        today: 'Сегодня',
        week: 'Эта неделя',
        weeks4: '4 недели',
        custom: 'Свои дни',
        from: 'Закрыто с',
        to: 'Закрыто по',
        reversed: 'Последний день стоит раньше первого.',
      },
      tokens: 'Выбранные признаки',
      facet: {
        category: 'Состояние',
        kind: 'Тип',
        priority: 'Приоритет',
        labels: 'Метка',
        holder: 'Исполнитель',
        project: 'Проект',
        goal: 'Цель или этап',
      },
      noProject: 'Без проекта',
      excluded: '{value}, исключено',
      remove: 'Убрать из фильтра: {name}',
      open: '{open}\u{A0}открытая из {total} | {open}\u{A0}открытые из {total} | {open}\u{A0}открытых из {total}',
      matched:
        '{matched} из {open}\u{A0}открытой | {matched} из {open}\u{A0}открытых | {matched} из {open}\u{A0}открытых',
      triaged:
        '{matched} не разобрано, из них {fresh}\u{A0}новая | {matched} не разобрано, из них {fresh}\u{A0}новые | {matched} не разобрано, из них {fresh}\u{A0}новых',
      triagedNew:
        '{fresh}\u{A0}новая из {total} не разобранных | {fresh}\u{A0}новые из {total} не разобранных | {fresh}\u{A0}новых из {total} не разобранных',
      closedToo: '{closed}\u{A0}закрытая | {closed}\u{A0}закрытые | {closed}\u{A0}закрытых',
      elsewhere: 'и {count} из других пространств',
      reset: 'Сбросить',
      incomplete:
        'Фильтр не поместился в адрес целиком: после перезагрузки сохранится только часть.',
      empty: 'По выбранным параметрам нет задач',
      resetAll: 'Сбросить фильтры',
    },
  },
} as const
