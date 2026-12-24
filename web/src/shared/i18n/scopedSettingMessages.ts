/* The words of a setting that holds a shared value and a space's own one. */

export const scopedSettingMessages = {
  en: {
    ownMark: 'own',
    giveBack: 'Use shared: {value}',
    giveBackName: 'Use shared: {value} — {label}',
    scope: {
      readOnly: 'This space’s store is read-only. You can view its settings here.',
      inSpace:
        'These are the values of space {space}. A row not marked “own” follows the shared value.',
      pickSpace: 'These values are shared by all spaces. To set one space’s, choose it at the top.',
    },
  },
  ru: {
    ownMark: 'своё',
    giveBack: 'Вернуть общее: {value}',
    giveBackName: 'Вернуть общее: {value} — {label}',
    scope: {
      readOnly:
        'Хранилище этого пространства доступно только для чтения. Здесь можно посмотреть его настройки.',
      inSpace: 'Это значения пространства {space}. Строка без пометки «своё» берёт общее значение.',
      pickSpace:
        'Это общие значения всех пространств. Чтобы задать значения одного, выберите его вверху.',
    },
  },
}
