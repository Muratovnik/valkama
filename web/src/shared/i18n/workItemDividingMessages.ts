/**
 * What a card says while it changes what work is part of: the «…» menu's actions, the dialogs
 * that rename the item and move it under another goal or stage, the window that splits a part
 * off a task, the questions asked in place before work is converted or moved out of its goal,
 * and where the conditions that left a task went.
 */
export const workItemDividingMessages = {
  en: {
    rename: {
      title: 'Rename work item',
      action: 'Rename work item',
      save: 'Save',
      stale: 'This task changed. Its current title is “{title}”. Reopen the editor to rename it.',
    },
    parentEdit: {
      title: 'Move to goal or stage',
      action: 'Move to goal or stage',
      destination: 'New goal or stage',
      empty: 'No matching goal or stage',
      move: 'Move',
      readFailed: 'Goals and stages could not be loaded.',
      stale: 'This task changed. Reopen the move dialog to use the current version.',
    },
    otherHolder: {
      task: 'Held by {holder}: the task is freed, and they are told.',
      parts: 'Held by {holder}: the conditions chosen go to the new task, and they are told.',
    },
    dividing: {
      action: {
        split: 'Split off a part',
        toStage: 'Turn into a stage',
        toGoal: 'Turn into a goal',
        toTask: 'Return to a task',
        moveOut: 'Move out of the goal',
      },
      split: {
        title: 'Split off a part',
        intro:
          'A new task stands beside this one, under the same parent and accepted as it is, and takes the conditions chosen.',
        name: 'Title',
        conditions: 'Conditions that go to the new task',
        untitled: 'Name the new task.',
        unchosen: 'Choose a condition: a part takes at least one.',
        changed:
          'Selected conditions changed or disappeared. Clear the selection and choose from the current list.',
        clearSelection: 'Clear selection',
        submit: 'Create',
        keep: 'Cancel',
      },
      convert: {
        goal: 'Turn {reference} into a goal? Its number, title, description, discussion, history, links, references and conditions with their ticks stay.',
        stage:
          'Turn {reference} into a stage? Its number, title, description, discussion, history, links, references and conditions with their ticks stay.',
        held: 'What was begun becomes a new task inside it, held by nobody.',
        projects: 'Its projects are dropped: the tasks inside carry projects.',
        keep: 'Cancel',
      },
      toTask: {
        goal: 'Return goal {reference} to a task? Nothing is inside.',
        stage:
          'Return stage {reference} to a task? Nothing is inside; its goal and its place in it stay.',
        confirm: 'Return to a task',
        keep: 'Cancel',
      },
      moveOut: {
        reason: 'Reason',
        question: 'Move {reference} out of {parent}? It goes to the top level, to «{state}».',
        questionPlain: 'Move {reference} out of {parent}? It goes to the top level.',
        reasonMissing: 'Say why it leaves: {parent} keeps the reason.',
        confirm: 'Move out',
        keep: 'Cancel',
      },
      moved: {
        title: 'Conditions moved to',
        count: '{n} condition | {n} conditions',
      },
    },
  },
  ru: {
    rename: {
      title: 'Переименовать задачу',
      action: 'Переименовать задачу',
      save: 'Сохранить',
      stale: 'Задача изменилась. Сейчас она называется «{title}». Откройте редактор заново.',
    },
    parentEdit: {
      title: 'Перенести в цель или этап',
      action: 'Перенести в цель или этап',
      destination: 'Новая цель или этап',
      empty: 'Нет подходящих целей и этапов',
      move: 'Перенести',
      readFailed: 'Не удалось загрузить цели и этапы.',
      stale: 'Задача изменилась. Откройте перенос заново, чтобы работать с текущей версией.',
    },
    otherHolder: {
      task: 'Исполнитель — {holder}: задача освободится, исполнитель об этом узнает.',
      parts:
        'Исполнитель — {holder}: выбранные условия уйдут в новую задачу, исполнитель об этом узнает.',
    },
    dividing: {
      action: {
        split: 'Отделить часть',
        toStage: 'Превратить в этап',
        toGoal: 'Превратить в цель',
        toTask: 'Вернуть в задачу',
        moveOut: 'Вынести из цели',
      },
      split: {
        title: 'Отделить часть',
        intro:
          'Новая задача встанет рядом с этой, под тем же родителем, принятая так же, и возьмёт выбранные условия.',
        name: 'Название',
        conditions: 'Условия, которые уйдут в новую задачу',
        untitled: 'Назовите новую задачу.',
        unchosen: 'Выберите условие: часть берёт хотя бы одно.',
        changed:
          'Выбранные условия изменились или удалены. Сбросьте выбор и выберите условия из актуального списка.',
        clearSelection: 'Сбросить выбор',
        submit: 'Создать',
        keep: 'Отмена',
      },
      convert: {
        goal: 'Превратить {reference} в цель? Останутся номер, название, описание, обсуждение, история, связи, ссылки и условия с отметками.',
        stage:
          'Превратить {reference} в этап? Останутся номер, название, описание, обсуждение, история, связи, ссылки и условия с отметками.',
        held: 'Начатое станет новой задачей внутри, без исполнителя.',
        projects: 'Проекты задачи снимаются: проекты несут задачи внутри.',
        keep: 'Отмена',
      },
      toTask: {
        goal: 'Вернуть цель {reference} в задачу? Внутри ничего нет.',
        stage:
          'Вернуть этап {reference} в задачу? Внутри ничего нет; цель и место в ней останутся.',
        confirm: 'Вернуть в задачу',
        keep: 'Отмена',
      },
      moveOut: {
        reason: 'Причина',
        question:
          'Вынести {reference} из {parent}? Задача встанет на верхний уровень, в «{state}».',
        questionPlain: 'Вынести {reference} из {parent}? Задача встанет на верхний уровень.',
        reasonMissing: 'Скажите, почему задача уходит: {parent} сохранит причину.',
        confirm: 'Вынести',
        keep: 'Отмена',
      },
      moved: {
        title: 'Условия ушли в',
        count: '{n} условие | {n} условия | {n} условий',
      },
    },
  },
} as const
