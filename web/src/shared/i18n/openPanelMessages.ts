export const openPanelMessages = {
  en: {
    statusUnknown: 'Session status unknown',
    silentTerminal: 'The session may still be running in a terminal.',
    panel: {
      running: 'The session is running',
      look: 'See it {where}:',
      silent: 'Last signal — {when}, {ago}. The session may have ended unexpectedly.',
      twoWriters:
        'If the original window is still open, a second process would write to the same transcript and could corrupt it.',
      offer: {
        'resume-in-terminal': 'Resume, if the window is closed',
        'copy': 'Copy the command, if the window is closed',
      },
    },
  },
  ru: {
    statusUnknown: 'Статус сессии неизвестен',
    silentTerminal: 'Возможно, сессия всё ещё идёт в терминале.',
    panel: {
      running: 'Сессия идёт',
      look: 'Посмотреть {where}:',
      silent: 'Последний сигнал — {when}, {ago}. Сессия могла завершиться без уведомления.',
      twoWriters:
        'Пока окно открыто, не запускайте сессию повторно. Одновременная запись из двух окон может повредить переписку.',
      offer: {
        'resume-in-terminal': 'Возобновить, если окно закрыто',
        'copy': 'Скопировать команду, если окно закрыто',
      },
    },
  },
}
