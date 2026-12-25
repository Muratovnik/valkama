/* The words of the kind colours group in Settings. A kind's own word is `workItem.kind`. */

export const kindColorMessages = {
  en: {
    title: 'Task type colors',
    kept: 'Kept on this device: a browser and the desktop app each remember their own.',
    // A row's word: a kind's own, but for the one colour a goal and a stage share.
    name: {
      bug: 'Bug',
      container: 'Goal and stage',
      improvement: 'Improvement',
      task: 'Task',
    },
    pick: '{kind} color',
    reset: 'Reset',
    resetName: 'Reset the {kind} color',
    resetAll: 'Reset all colors',
    allReset: 'All colors are back to the defaults',
    wasReset: 'The color of «{kind}» is back to the default',
    poor: 'Hard to read on the dark background. You can keep it; the icon and the word will just stand out less.',
  },
  ru: {
    title: 'Цвета типов задач',
    kept: 'Хранится на этом устройстве: браузер и приложение помнят его отдельно.',
    name: {
      bug: 'Дефект',
      container: 'Цель и этап',
      improvement: 'Улучшение',
      task: 'Задача',
    },
    pick: 'Цвет типа «{kind}»',
    reset: 'Сбросить',
    resetName: 'Сбросить цвет типа «{kind}»',
    resetAll: 'Сбросить все цвета',
    allReset: 'Все цвета сброшены',
    wasReset: 'Цвет «{kind}» сброшен',
    poor: 'На тёмном фоне читается плохо. Цвет можно оставить, просто значок и слово будут заметны хуже.',
  },
}
