/**
 * The words of the context composition's vocabulary, wherever a class or a fixed subject is named:
 * a class by its key (`classes`), and a subject the vocabulary fixes by a word of its own
 * (`subjects`); any other subject is said as the client wrote it. One table, so the Analytics
 * section and an item's card name a class alike: `analyticsContextMessages` holds it under
 * `analytics.context`, and `workItemUsageMessages` under `workItem.usage.context`.
 */
export const contextSourceMessages = {
  en: {
    classes: {
      base: 'System part',
      instructions: 'Instructions',
      skill: 'Skills',
      tool: 'Tools',
      hook: 'Hooks',
      reminder: 'Reminders',
      subagent: 'Subagents',
      user: 'Person',
      compaction: 'Compaction',
      output: 'Model output',
      unattributed: 'Not attributed',
      advisor: 'Adviser',
    },
    subjects: {
      system: 'System text',
      toolsBuiltin: 'Tool schemas',
      global: 'Global file',
      project: 'Project file',
      nested: 'Nested files',
      rules: 'Rules',
      summary: 'Summary',
      text: 'Messages',
      queued: 'Queued messages',
      response: 'Response',
    },
  },
  ru: {
    classes: {
      base: 'Системная часть',
      instructions: 'Инструкции',
      skill: 'Навыки',
      tool: 'Инструменты',
      hook: 'Хуки',
      reminder: 'Напоминания',
      subagent: 'Субагенты',
      user: 'Человек',
      compaction: 'Сжатие',
      output: 'Ответ модели',
      unattributed: 'Не разнесено',
      advisor: 'Советник',
    },
    subjects: {
      system: 'Системный текст',
      toolsBuiltin: 'Схемы инструментов',
      global: 'Глобальный файл',
      project: 'Файл проекта',
      nested: 'Вложенные файлы',
      rules: 'Правила',
      summary: 'Сводка',
      text: 'Сообщения',
      queued: 'Сообщения в очереди',
      response: 'Ответ',
    },
  },
}
