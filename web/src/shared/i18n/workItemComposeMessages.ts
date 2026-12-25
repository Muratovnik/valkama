/*
 * What the new-task dialog's own fields say: the labels and the parent it searches, the project,
 * the switch that leaves the card unsorted, and why a write failed.
 */

export const workItemComposeMessages = {
  en: {
    compose: {
      labelsHint: 'pick one, or type a new one',
      labelsEmpty: 'No labels yet: type one',
      addLabel: 'Add “{label}”',
      labelLimit: 'Shorten the label to 64 characters or fewer.',
      removeLabel: 'Remove label {label}',
      templates: {
        label: 'Template',
        none: 'No template',
        task: '## Why\n\n\n## What to do\n\n\n## Constraints\n\n\n## How to check it\n\n',
        bug: '## Steps to reproduce\n\n\n## What happened\n\n\n## Expected behavior\n\n\n## Related behavior to preserve\n\n',
        improvement:
          '## What gets in the way now\n\n\n## What it should become\n\n\n## Who needs it and when\n\n\n## What to leave as it is\n\n',
        goal: '## What result is needed\n\n\n## In scope\n\n\n## Out of scope\n\n\n## How to tell it is reached\n\n',
      },
      noGoal: 'No goal',
      parentsEmpty: 'No parent matches',
      titleRequired: 'Enter a title to create it.',
      conditions: 'Conditions',
      conditionsHint:
        'What the work closes on, one condition per line. List marks such as “- [ ]” are dropped.',
      conditionsCount: 'Will add {n} condition. | Will add {n} conditions.',
      conditionsMany: 'At most {max} conditions: take {over} out.',
      conditionLong:
        'Line {line} of the conditions is over {max} characters: shorten it by {over}.',
      chooseOpenParent: 'Choose an open parent or clear the parent field.',
      project: 'Project',
      anyProject: 'Any project',
      newTitle: {
        bug: 'New bug',
        goal: 'New goal',
        improvement: 'New improvement',
        stage: 'New stage',
      },
      newInSpace: '{heading} in {key}',
      created: 'Created {reference}.',
      destination: 'Will be created in {space}, in “{state}”.',
      destinationUnreadable:
        'The destination workflow could not be read. Creation waits for its state to be known.',
      retryContext: 'Read destination again',
      anyProjectWhy: 'A goal or stage names no project: it holds the work of any.',
      triage: 'Into “{state}”',
      createAction: 'Create',
      savedEarlier:
        'An earlier version was saved. Your latest changes are still in this form. Copy them to the existing task before closing.',
      refused: 'The work was not created: {reason}',
    },
  },
  ru: {
    compose: {
      labelsHint: 'выберите или введите новую',
      labelsEmpty: 'Меток пока нет: введите новую',
      addLabel: 'Добавить «{label}»',
      labelLimit: 'Сократите метку до 64 символов.',
      removeLabel: 'Убрать метку {label}',
      templates: {
        label: 'Шаблон',
        none: 'Без шаблона',
        task: '## Зачем\n\n\n## Что сделать\n\n\n## Ограничения\n\n\n## Как проверить\n\n',
        bug: '## Как воспроизвести\n\n\n## Что произошло\n\n\n## Ожидаемое поведение\n\n\n## Что должно продолжить работать\n\n',
        improvement:
          '## Что мешает сейчас\n\n\n## Как должно стать\n\n\n## Кому и когда это нужно\n\n\n## Что оставить как есть\n\n',
        goal: '## Какой нужен результат\n\n\n## Что входит\n\n\n## Что не входит\n\n\n## Как понять, что цель достигнута\n\n',
      },
      noGoal: 'Без цели',
      parentsEmpty: 'Такого родителя нет',
      titleRequired: 'Чтобы создать, укажите название.',
      conditions: 'Условия',
      conditionsHint:
        'По ним работа закроется: каждая строка — условие. Значки списка вроде «- [ ]» убираются.',
      conditionsCount:
        'Будет добавлено {n} условие. | Будет добавлено {n} условия. | Будет добавлено {n} условий.',
      conditionsMany: 'Условий может быть не больше {max}: уберите {over}.',
      conditionLong: 'Строка {line} в условиях длиннее {max} знаков: сократите на {over}.',
      chooseOpenParent: 'Выберите открытого родителя или очистите поле «Родитель».',
      project: 'Проект',
      anyProject: 'Любой проект',
      newTitle: {
        bug: 'Новый дефект',
        goal: 'Новая цель',
        improvement: 'Новое улучшение',
        stage: 'Новый этап',
      },
      newInSpace: '{heading} в {key}',
      created: 'Создана задача {reference}.',
      destination: 'Будет создано в {space}, состояние «{state}».',
      destinationUnreadable:
        'Не удалось прочитать процесс пространства. Создание станет доступно, когда будет известно начальное состояние.',
      retryContext: 'Прочитать пространство заново',
      anyProjectWhy: 'Цель или этап не называет проекта: в них работа любых проектов.',
      triage: 'В «{state}»',
      createAction: 'Создать',
      savedEarlier:
        'Предыдущая версия уже сохранена. Последние правки остались в форме. Скопируйте их перед закрытием и перенесите в созданную задачу.',
      refused: 'Работа не создана: {reason}',
    },
  },
} as const
