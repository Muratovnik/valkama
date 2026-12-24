/**
 * What a work item's card says in its head: who the item is, what holds for
 * it, and the one thing to do about it — or why there is nothing to do.
 *
 * The state is said once, by the control that moves it. The head used to say
 * it twice, as a fact in a grid and again as a «Перевести в» select a row below.
 */
export const workItemHeadMessages = {
  en: {
    head: {
      updated: 'updated {date}',
      copyReference: 'Copy {reference}',
      copyReferenceHint: 'Copy the number',
      referenceCopied: '{reference} copied',
      referenceCopyFailed: '{reference} not copied',
      copyLink: 'Copy link to {reference}',
      linkCopied: 'Link copied',
      linkCopyFailed: 'Link not copied',
      more: 'More',
      state: 'State: {state}. Move to another state',
      priority: 'Priority: {priority}. Change it',
      addLabel: 'Add a label',
      undoPriority: 'Restore previous priority',
      undoLabels: 'Restore previous labels',
      undoRefused: 'The change could not be undone.',
      undoConflict: 'The task changed again. The later edit was kept.',
      blockReason: 'Blocking reason',
      noBlockReason: 'Blocked with no reason recorded',
      ancestorBlocker: 'A parent goal or stage is waiting on other work.',
      ancestorOnWord: 'A parent goal or stage waits for your word, so agents do not take this.',
      taskOwner: 'Task owner',
      holder: 'Held by',
      subscribers: 'Subscribed',
    },
  },
  ru: {
    head: {
      updated: 'обновлено {date}',
      copyReference: 'Скопировать {reference}',
      copyReferenceHint: 'Скопировать номер',
      referenceCopied: '{reference} скопирован',
      referenceCopyFailed: '{reference} не скопирован',
      copyLink: 'Копировать ссылку на {reference}',
      linkCopied: 'Ссылка скопирована',
      linkCopyFailed: 'Ссылка не скопирована',
      more: 'Ещё',
      state: 'Состояние: {state}. Перевести в другое',
      priority: 'Приоритет: {priority}. Изменить',
      addLabel: 'Добавить метку',
      undoPriority: 'Вернуть прежний приоритет',
      undoLabels: 'Вернуть прежние метки',
      undoRefused: 'Не удалось отменить изменение.',
      undoConflict: 'Задачу уже изменили. Более поздняя правка сохранена.',
      blockReason: 'Причина блокировки',
      noBlockReason: 'Заблокировано, причина не записана',
      ancestorBlocker: 'Родительская цель или этап ждёт завершения другой работы.',
      ancestorOnWord:
        'Родительская цель или этап ждёт вашего слова, и агенты не возьмут эту работу.',
      taskOwner: 'Ответственный',
      holder: 'Исполнитель',
      subscribers: 'Подписаны',
    },
  },
} as const
