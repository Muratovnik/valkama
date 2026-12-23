/**
 * Whether an entry's text reached an agent's session, as the card says it under the entry.
 * The words name what was observed, a hook's output or a queue's answer, never that the agent
 * read the text. A missing confirmation is said as that, not as a failed delivery.
 */
export const noticeDeliveryMessages = {
  en: {
    summary: 'Notification delivery',
    unconfirmed: 'Notification delivery: not confirmed',
    partial: 'Notification delivery: not confirmed for everyone',
    none: 'No confirmation that the text was handed over',
    noneReplied:
      'No confirmation that the text was handed over, but the agent replied in this thread',
    hook_output: 'Notification included in client hook output',
    hook_excerpt: 'Excerpt included in client hook output',
    queued: 'Notification accepted by the queue',
    queue_uncertain: 'It is unclear whether the queue accepted the notification',
    wake_limit: 'Waits for the recipient’s next action: the hourly wake limit is spent',
    limited: 'The entry will not wake this session later. No need to submit it again.',
    queue_failed: 'Could not queue the notification',
    share: 'Share the work item link in this session. No need to submit the entry again.',
    check: 'First refresh the card and check the queue in this session. Do not resubmit the entry.',
    agent: 'Agent {agent}',
  },
  ru: {
    summary: 'Доставка уведомления',
    unconfirmed: 'Доставка уведомления: подтверждения нет',
    partial: 'Доставка уведомления: подтверждена не всем',
    none: 'Нет подтверждения, что текст передан',
    noneReplied: 'Нет подтверждения, что текст передан, но агент ответил в этой ветке',
    hook_output: 'В выводе хука клиента есть уведомление',
    hook_excerpt: 'В выводе хука клиента есть фрагмент записи',
    queued: 'Уведомление принято в очередь',
    queue_uncertain: 'Неизвестно, попало ли уведомление в очередь',
    wake_limit: 'Ждёт следующего действия адресата: исчерпан часовой лимит пробуждений',
    limited: 'Позже эта запись сессию не разбудит. Повторять её не нужно.',
    queue_failed: 'Не удалось добавить уведомление в очередь',
    share: 'Передайте ссылку на задачу в эту сессию. Повторять запись не нужно.',
    check:
      'Сначала обновите карточку и проверьте очередь в этой сессии. Не отправляйте запись повторно.',
    agent: 'Агент {agent}',
  },
}
