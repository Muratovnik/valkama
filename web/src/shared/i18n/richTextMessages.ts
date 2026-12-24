/**
 * The words of free text: the markdown editor, and the links a text's
 * references become (`RichText`, `MarkdownEditor`, the reference layers).
 * A path's words have a file of their own and are carried here, because the
 * locale catalogues are held to the size they have.
 */
import { documentLinkMessages } from '@/shared/i18n/documentLinkMessages.ts'

export const richTextMessages = {
  en: {
    documentLinks: documentLinkMessages.en.documentLinks,
    editor: {
      write: 'Write',
      preview: 'Preview',
      view: 'Write or preview formatting',
      hint: 'Markdown · Ctrl+Enter',
      required: 'required',
      tooLong: 'Shorten the text to {limit} characters.',
      tools: 'Formatting',
      tool: {
        mention: 'Mention a task, a conversation or a file',
        bold: 'Bold',
        italic: 'Italic',
        code: 'Code',
        link: 'Link',
        list: 'Bulleted list',
      },
      suggestions: 'Mentions',
      kinds: { task: 'Tasks', session: 'Conversations', file: 'Files' },
      found: 'Nothing found | One match found | {count} matches found',
      noSuggestions: 'Nothing matches “{query}”.',
      queryPrompt:
        "Type a task's number, or a word from the name of a task, a conversation or a file.",
    },
    textFrames: {
      table: 'Table: {columns}',
      tableBare: 'Table',
      code: 'Code block',
      codeIn: 'Code block: {language}',
    },
    textLinks: {
      openItem: 'Open task {reference}',
      openSession: 'Open session',
      showCommit: 'Show commit',
      showMemory: 'Read memory',
      incomplete: 'Some sources were unavailable. Try opening {reference} again.',
      lookupFailed: 'Could not look up {reference}. Try again.',
      notFound: 'Task {reference} was not found.',
      failed: 'Git could not be asked. Try again later.',
      commitMissing:
        "Git did not find this commit in the task's project, the configured document roots or any other registered project.",
      memoryMissing: 'AgentMemory could not find this record for the task.',
      memoryDisconnected: 'Check the local AgentMemory access key.',
      memoryUnavailable: 'Could not load the text from AgentMemory.',
      memoryTruncated: 'Only the beginning of this record is shown.',
    },
  },
  ru: {
    documentLinks: documentLinkMessages.ru.documentLinks,
    editor: {
      write: 'Текст',
      preview: 'Предпросмотр',
      view: 'Текст или предпросмотр оформления',
      hint: 'Markdown · Ctrl+Enter',
      required: 'обязательно',
      tooLong: 'Сократите текст до {limit} символов.',
      tools: 'Форматирование',
      tool: {
        mention: 'Упомянуть задачу, переписку или файл',
        bold: 'Жирный',
        italic: 'Курсив',
        code: 'Код',
        link: 'Ссылка',
        list: 'Маркированный список',
      },
      suggestions: 'Упоминания',
      kinds: { task: 'Задачи', session: 'Переписки', file: 'Файлы' },
      found: 'Найден {count} вариант | Найдено {count} варианта | Найдено {count} вариантов',
      noSuggestions: 'По «{query}» ничего не найдено.',
      queryPrompt: 'Введите номер задачи или слово из названия задачи, переписки либо файла.',
    },
    textFrames: {
      table: 'Таблица: {columns}',
      tableBare: 'Таблица',
      code: 'Фрагмент кода',
      codeIn: 'Фрагмент кода: {language}',
    },
    textLinks: {
      openItem: 'Открыть задачу {reference}',
      openSession: 'Открыть сессию',
      showCommit: 'Показать коммит',
      showMemory: 'Прочитать запись',
      incomplete: 'Часть источников недоступна. Попробуйте открыть {reference} ещё раз.',
      lookupFailed: 'Не удалось выполнить поиск по номеру {reference}. Попробуйте ещё раз.',
      notFound: 'Задача {reference} не найдена.',
      failed: 'Не удалось спросить git. Попробуйте ещё раз позже.',
      commitMissing:
        'Git не нашёл этот коммит ни в проекте задачи, ни в настроенных корнях документов, ни в других зарегистрированных проектах.',
      memoryMissing: 'В AgentMemory не нашлось такой записи для этой задачи.',
      memoryDisconnected: 'Проверьте ключ доступа к локальной службе AgentMemory.',
      memoryUnavailable: 'Не удалось прочитать текст из AgentMemory.',
      memoryTruncated: 'Показано только начало записи.',
    },
  },
} as const
