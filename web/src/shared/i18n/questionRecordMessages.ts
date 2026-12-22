/**
 * The words of a question's record that do not depend on its kind: the step an answer that cannot
 * be taken back asks with, putting a question off, a question its task's
 * closing took away, and accepting what is recommended in several blocks at once.
 */
export const questionRecordMessages = {
  en: {
    record: {
      asked: 'Confirm “{deed}”: {effect}',
      askedBare: 'Confirm “{deed}”.',
      laterName: 'When to come back to the question',
      putOff: 'Put off',
      sendBack: 'Return to work',
      toFix: 'What to fix',
      toFixHint: 'The agent gets this together with the return',
      toFixFirst: 'Write what to fix.',
      untilPast: 'That day has come. Choose a later one.',
      untilCount: 'Count from 1 to 999 new comments.',
      withdrawn: 'Question withdrawn: {reference} was closed',
      menu: 'Question actions',
      acceptAll: 'Review recommendations',
      reviewTitle: 'Proposed answers',
      recipient: 'To {name}',
      suggested: 'suggested',
      held: 'Wait for the pending operation or check the status of the affected question.',
      closeReview: 'Close preview',
      changed: 'The proposed answers changed. Review them again before sending.',
      acceptN: 'Accept {n}',
      left: 'No matching recommendation for {n}\u{A0}more.',
      sent: 'Sent: {sent} of {total}.',
      sentPart:
        'The server confirmed {sent} of {total} on submission. Not confirmed — {failed}. Check each question for the latest status.',
    },
  },
  ru: {
    record: {
      asked: 'Подтвердите «{deed}»: {effect}',
      askedBare: 'Подтвердите «{deed}».',
      laterName: 'Когда вернуться к вопросу',
      putOff: 'Отложить',
      sendBack: 'Вернуть в работу',
      toFix: 'Что исправить',
      toFixHint: 'Агент получит это вместе с возвратом',
      toFixFirst: 'Напишите, что исправить.',
      untilPast: 'Этот день уже наступил. Выберите более поздний.',
      untilCount: 'Число новых комментариев — от 1 до 999.',
      withdrawn: 'Вопрос снят: {reference} закрыта',
      menu: 'Действия с вопросами',
      acceptAll: 'Посмотреть рекомендации',
      reviewTitle: 'Ответы к отправке',
      recipient: 'Получатель — {name}',
      suggested: 'рекомендация',
      held: 'Дождитесь завершения операции или проверьте статус вопроса.',
      closeReview: 'Закрыть просмотр',
      changed: 'Состав ответов изменился. Перед отправкой проверьте его ещё раз.',
      acceptN: 'Принять {n}',
      left: 'Без подходящей рекомендации\u{A0}—\u{A0}{n}.',
      sent: 'Отправлено: {sent} из {total}.',
      sentPart:
        'При отправке сервер подтвердил {sent} из {total}. Не подтверждено — {failed}. Текущий статус указан в каждом вопросе.',
    },
  },
}
