export const openPanelMessages = {
  en: {
    statusUnknown: 'Session status unknown',
    silentTerminal: 'The session may still be running in a terminal.',
    panel: {
      running: 'The session is running',
      look: 'See it {where}:',
      silent: 'Last sign of it: {when}, {ago}. It may have crashed without saying so.',
      twoWriters:
        'If its window is still open, a second process would write to the same transcript, and the two would spoil each other’s work.',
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
      silent: 'Последний сигнал: {when}, {ago}. Возможно, она упала, не успев об этом сказать.',
      twoWriters:
        'Если её окно ещё открыто, второй процесс начнёт писать в тот же транскрипт, и они испортят работу друг другу.',
      offer: {
        'resume-in-terminal': 'Возобновить, если окно закрыто',
        'copy': 'Скопировать команду, если окно закрыто',
      },
    },
  },
}
