/**
 * What a card says while it closes work or puts it off: the state menu's actions, the window
 * that puts work off, the reason asked in place before a task is cancelled, the window that
 * lists what a goal's cancel closes, the window that confirms a close and what it says once work
 * opened under the goal meanwhile, the step a former holder marked, and the put-off work's own
 * fact.
 */
export const workItemClosingMessages = {
  en: {
    closeActions: {
      action: {
        defer: 'Put off…',
        cancel: 'Cancel…',
        confirm: 'Confirm close',
      },
      defer: {
        title: 'Put off',
        reason: 'Why it waits',
        reasonMissing: 'Say why it waits: it is read when the work comes back.',
        submit: 'Put off',
        keep: 'Cancel',
      },
      cancelTask: {
        reason: 'Reason',
        question: 'Cancel {reference}? The card closes as «{state}».',
        reasonMissing: 'Say why it is cancelled.',
        confirm: 'Cancel task',
        keep: 'Keep',
        reopen: 'The card changed. Reopen it before trying again.',
      },
      cancelGoal: {
        title: 'Cancel goal',
        titleStage: 'Cancel stage',
        intro: 'Everything open under the goal closes:',
        introStage: 'Everything open under the stage closes:',
        empty: 'Only this goal will be cancelled.',
        emptyStage: 'Only this stage will be cancelled.',
        reason: 'Reason',
        reasonMissing: 'Say why it is cancelled: every card under it keeps the reason.',
        reasonMissingEmpty: 'Say why it is cancelled.',
        dependents: 'Waiting on them',
        waiting: 'Dependent cards: {count}',
        waitsOn: 'waits on {reference}',
        waitsDeferred: 'put off until {reference}',
        holder: 'held by {holder}',
        nobody: 'held by nobody',
        changed:
          'The list changed while the window was open. Check the updated list and confirm again.',
        changedRow: 'changed',
        newRow: 'new',
        reading: 'Reading what closes…',
        readFailed: 'What closes could not be read.',
        retry: 'Retry',
        confirm: 'Cancel {n} card | Cancel {n} cards',
        keep: 'Keep goal',
        keepStage: 'Keep stage',
        submitting: 'Cancelling…',
      },
      confirm: {
        title: 'Confirm close',
        conditions: 'Conditions of the whole',
        none: 'No conditions: it is checked against its description',
        closed: 'Cancelled and moved out',
        cancelled: 'Cancelled',
        movedOut: 'Moved out',
        reason: '{how} · Reason: {reason}',
        unticked: 'Tick every condition to confirm.',
        changed: 'The card changed. Review the updated card before confirming its close.',
        submit: 'Confirm',
        keep: 'Cancel',
        reopened: {
          goal: 'The goal is at work again, work opened under it: {references}. There is nothing to confirm.',
          goalUnnamed:
            'The goal is at work again, work opened under it. There is nothing to confirm.',
          stage:
            'The stage is at work again, work opened under it: {references}. There is nothing to confirm.',
          stageUnnamed:
            'The stage is at work again, work opened under it. There is nothing to confirm.',
          close: 'Close',
        },
      },
      mark: {
        confirm: 'Confirm',
        confirmStep: 'Confirm the condition {step}',
      },
      deferred: {
        label: 'Put off',
        day: 'until {date}',
        card: 'until {reference} closes',
        comments: 'until {n} new comment | until {n} new comments',
        either: '{day} or {comments}, whichever comes first',
      },
    },
  },
  ru: {
    closeActions: {
      action: {
        defer: 'Отложить…',
        cancel: 'Отменить…',
        confirm: 'Подтвердить закрытие',
      },
      defer: {
        title: 'Отложить',
        reason: 'Почему ждёт',
        reasonMissing: 'Скажите, почему работа ждёт: это прочтут, когда она вернётся.',
        submit: 'Отложить',
        keep: 'Отмена',
      },
      cancelTask: {
        reason: 'Причина',
        question: 'Отменить {reference}? Карточка закроется как «{state}».',
        reasonMissing: 'Скажите, почему задача отменяется.',
        confirm: 'Отменить задачу',
        keep: 'Оставить как есть',
        reopen: 'Карточка изменилась. Откройте её заново и повторите попытку.',
      },
      cancelGoal: {
        title: 'Отменить цель',
        titleStage: 'Отменить этап',
        intro: 'Закроется всё, что под целью:',
        introStage: 'Закроется всё, что под этапом:',
        empty: 'Будет отменена только эта цель.',
        emptyStage: 'Будет отменён только этот этап.',
        reason: 'Причина',
        reasonMissing: 'Скажите, почему отменяете: эту причину сохранит каждая карточка внутри.',
        reasonMissingEmpty: 'Скажите, почему отменяете.',
        dependents: 'От них зависят',
        waiting: 'Зависимых карточек: {count}',
        waitsOn: 'ждёт {reference}',
        waitsDeferred: 'отложена до {reference}',
        holder: 'исполнитель: {holder}',
        nobody: 'исполнитель: никто',
        changed:
          'Список изменился, пока окно было открыто. Проверьте новый список и подтвердите заново.',
        changedRow: 'изменилась',
        newRow: 'новая',
        reading: 'Читается, что закроется…',
        readFailed: 'Не удалось прочитать, что закроется.',
        retry: 'Повторить',
        confirm: 'Отменить {n} карточку | Отменить {n} карточки | Отменить {n} карточек',
        keep: 'Оставить цель',
        keepStage: 'Оставить этап',
        submitting: 'Отменяем…',
      },
      confirm: {
        title: 'Подтвердить закрытие',
        conditions: 'Условия о целом',
        none: 'Условий нет: проверяется по описанию',
        closed: 'Отменённые и вынесенные',
        cancelled: 'Отменено',
        movedOut: 'Вынесено',
        reason: '{how} · Причина: {reason}',
        unticked: 'Отметьте все условия, чтобы подтвердить.',
        changed: 'Карточка изменилась. Проверьте её заново перед подтверждением закрытия.',
        submit: 'Подтвердить',
        keep: 'Отмена',
        reopened: {
          goal: 'Цель снова в работе, под ней открыта работа: {references}. Подтверждать нечего.',
          goalUnnamed: 'Цель снова в работе, под ней открылась работа. Подтверждать нечего.',
          stage: 'Этап снова в работе, под ним открыта работа: {references}. Подтверждать нечего.',
          stageUnnamed: 'Этап снова в работе, под ним открылась работа. Подтверждать нечего.',
          close: 'Закрыть',
        },
      },
      mark: {
        confirm: 'Подтвердить',
        confirmStep: 'Подтвердить условие {step}',
      },
      deferred: {
        label: 'Отложено',
        day: 'до {date}',
        card: 'до закрытия {reference}',
        comments:
          'до {n} нового комментария | до {n} новых комментариев | до {n} новых комментариев',
        either: '{day} или {comments} — что наступит раньше',
      },
    },
  },
} as const
