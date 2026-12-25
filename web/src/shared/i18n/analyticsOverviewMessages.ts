/**
 * The overview of the Analytics page: the period's chart beside the period before, what its
 * change is made of, and the first values of the dimensions a person asks about most. Joined into the
 * page's own messages as `analytics.overview`.
 */
export const analyticsOverviewMessages = {
  en: {
    risenFrom: '↑ from {before} in {period}',
    chartFailed: 'The period by project could not be loaded, so its chart is not drawn.',
    before: { word: 'period before' },
    changes: {
      title: 'Changes',
      against: '{measure}: change against {period}',
      moved: '{measure}: {whole} against {period}',
      label: 'Changes compared with {period}',
      still: 'Nothing moved',
      unknown: 'No comparable data',
      rest: 'The rest',
      partial: 'Some work lacks comparable measurements.',
      unread: 'The period before could not be loaded, so nothing is compared.',
    },
    cards: {
      label: 'The first values of the period',
      open: 'Open the section',
      failed: 'The values could not be loaded.',
      empty: 'Nothing spent in this period.',
      work_item: 'Tasks',
      model: 'Models',
      role: 'Roles',
      project: 'Projects',
    },
  },
  ru: {
    risenFrom: '↑ с {before} за период {period}',
    chartFailed: 'Не удалось загрузить период по проектам, поэтому график не нарисован.',
    before: { word: 'прошлый период' },
    changes: {
      title: 'Изменения',
      against: '{measure}: изменение к периоду {period}',
      moved: '{measure}: {whole} к периоду {period}',
      label: 'Изменения по сравнению с периодом {period}',
      still: 'Без изменений',
      unknown: 'Нет сопоставимых данных',
      rest: 'Остальное',
      partial: 'Для части работы нет сопоставимых измерений.',
      unread: 'Не удалось загрузить прошлый период, поэтому сравнения нет.',
    },
    cards: {
      label: 'Первые значения периода',
      open: 'Открыть раздел',
      failed: 'Не удалось загрузить значения.',
      empty: 'За этот период ничего не потрачено.',
      work_item: 'Задачи',
      model: 'Модели',
      role: 'Роли',
      project: 'Проекты',
    },
  },
} as const
