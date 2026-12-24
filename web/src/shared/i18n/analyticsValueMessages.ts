/**
 * How the Analytics page says a value of a dimension where its id is not what a reader reads: work
 * with no value there, a task's several projects, work nobody can place, an account by what tells
 * it apart where the owner gave it no name (`useSpendingWords.seatLabel`), a deleted task and the
 * folded rest.
 * `analyticsMessages` holds these under `analytics.values`.
 */
export const analyticsValueMessages = {
  en: {
    none: {
      work_item: 'No task',
      launch_class: 'The session itself',
      project: 'No project',
      other: 'No value',
    },
    effort: {
      none: 'none',
      minimal: 'minimal',
      low: 'low',
      medium: 'medium',
      high: 'high',
      xhigh: 'Very high effort (xhigh)',
      max: 'maximum',
      persistent: 'persistent',
      ultracode: 'UltraCode',
    },
    desktop: 'Desktop app',
    codexDesktop: 'Codex Desktop',
    several: 'Several projects',
    noTaskDetail: 'Combined total',
    buildLaunch: 'Implementation run ({code})',
    unknown: 'Unknown',
    unknownClient: 'Unknown client',
    unknownEnvironment: 'Unknown environment',
    seat: {
      unplaced: '{organization} · account not known',
      weekly: '{organization} · weekly reset {reset}',
      shared: 'may be two accounts',
    },
    deleted: 'Deleted task',
    other: 'Other, {count} more | Other, {count} more',
    restNames: '{names} and {count} more',
  },
  ru: {
    none: {
      work_item: 'Без задачи',
      launch_class: 'Сама сессия',
      project: 'Без проекта',
      other: 'Без значения',
    },
    effort: {
      none: 'нет',
      minimal: 'минимальное',
      low: 'низкое',
      medium: 'среднее',
      high: 'высокое',
      xhigh: 'Очень высокое усилие (xhigh)',
      max: 'максимальное',
      persistent: 'постоянное',
      ultracode: 'UltraCode',
    },
    desktop: 'Настольное приложение',
    codexDesktop: 'Codex Desktop',
    several: 'Несколько проектов',
    noTaskDetail: 'Сумма по выборке',
    buildLaunch: 'Запуск на реализацию ({code})',
    unknown: 'Неизвестно',
    unknownClient: 'Клиент неизвестен',
    unknownEnvironment: 'Среда неизвестна',
    seat: {
      unplaced: '{organization} · аккаунт не определён',
      weekly: '{organization} · недельный сброс {reset}',
      shared: 'возможно, два аккаунта',
    },
    deleted: 'Удалённая задача',
    other: 'Остальное, ещё {count} | Остальное, ещё {count} | Остальное, ещё {count}',
    restNames: '{names} и ещё {count}',
  },
}
