/**
 * What the space window's specs share: the sizes and languages they run at, the words they
 * find the window's controls by, and opening the home at a size.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { globalScope } from './planningFixtures.ts'

export const SIZES = [
  { lang: 'en', width: 1280, height: 800 },
  { lang: 'en', width: 620, height: 800 },
  { lang: 'en', width: 390, height: 844 },
  { lang: 'ru', width: 1280, height: 800 },
  { lang: 'ru', width: 620, height: 800 },
  { lang: 'ru', width: 390, height: 844 },
] as const

/**
 * The window's words in each language. `remove` is the foot's button that removes the space
 * itself, not a project's: a project's row says «Remove <name> from the space» («Убрать <name> из
 * пространства»), so `remove` finds none of them.
 */
export const WORDS = {
  en: {
    newSpace: 'New space',
    menu: 'Space actions',
    createEntry: 'New space',
    configureEntry: 'Configure space',
    configure: (key: string) => `Configure space ${key}`,
    configureWord: '«Configure space»',
    editTitle: (key: string) => new RegExp(`^Space (?:.+ [(]${key}[)]|${key})$`, 'u'),
    name: 'Name',
    key: 'Key',
    keyHint: (key: string) => `The key locks after the first work item (${key}‑1)`,
    keyInvalid: '2 to 8 Latin letters and digits, starting with a letter',
    keyMoves: (key: string) =>
      `Projects move to the new key. The key locks after the first work item (${key}‑1)`,
    projects: 'Projects',
    add: 'Add project',
    next: 'Next',
    back: 'Back',
    create: 'Create',
    createBare: 'Create without projects',
    save: 'Save',
    remove: 'Remove space',
    removeGo: 'Remove',
    retry: 'Retry binding',
    keyRule: /2 to 8 Latin letters/gu,
    renamed: 'Agents won’t find this space by its old name. Work item numbers stay the same',
    cancel: 'Cancel',
    nameTaken: 'Nothing was changed: another space already has this name.',
    fromFolder: 'New project from folder',
    projectName: 'Project name',
    folder: 'Project folder',
    addTitle: 'Add a project to Atlas (ATL)',
    locked: 'Space Atlas (ATL)',
    moves: 'Move from NW to ATL. Existing tasks stay in the original space.',
    held: 'choose another default project in NW',
    keyTaken: 'Nothing was changed: another space already has this key.',
    occupiedKey: 'another space already has this key',
    replaceKey: 'Choose a different key.',
    busy: 'Space ATL was created; its projects were not bound: another command is writing the project registry right now; try again.',
  },
  ru: {
    newSpace: 'Новое пространство',
    menu: 'Действия с пространством',
    createEntry: 'Новое пространство',
    configureEntry: 'Настроить пространство',
    configure: (key: string) => `Настроить пространство ${key}`,
    configureWord: '«Настроить пространство»',
    editTitle: (key: string) => new RegExp(`^Пространство (?:.+ [(]${key}[)]|${key})$`, 'u'),
    name: 'Название',
    key: 'Ключ',
    keyHint: (key: string) => `После первой задачи (${key}‑1) ключ нельзя изменить`,
    keyInvalid: 'От 2 до 8 латинских букв и цифр, первая — буква',
    keyMoves: (key: string) =>
      `Проекты перейдут на новый ключ. После первой задачи (${key}‑1) ключ нельзя изменить`,
    projects: 'Проекты',
    add: 'Добавить проект',
    next: 'Далее',
    back: 'Назад',
    create: 'Создать',
    createBare: 'Создать без проектов',
    save: 'Сохранить',
    remove: 'Удалить пространство',
    removeGo: 'Удалить',
    retry: 'Повторить привязку',
    keyRule: /От 2 до 8 латинских букв/gu,
    renamed: 'Агенты не найдут пространство по старому имени. Номера задач сохранятся',
    cancel: 'Отмена',
    nameTaken: 'Ничего не изменено: это имя уже у другого пространства.',
    fromFolder: 'Новый проект по папке',
    projectName: 'Название проекта',
    folder: 'Папка проекта',
    addTitle: 'Добавить проект в Atlas (ATL)',
    locked: 'Пространство Atlas (ATL)',
    moves: 'Из NW в ATL. Прежние задачи останутся в исходном пространстве.',
    held: 'Основной проект NW',
    keyTaken: 'Ничего не изменено: этот ключ уже у другого пространства.',
    occupiedKey: 'этот ключ уже у другого пространства',
    replaceKey: 'Выберите другой ключ.',
    busy: 'Пространство ATL создано, проекты не привязаны: реестр проектов сейчас пишет другая команда; повторите.',
  },
} as const

/** The home at the size's width and height, once its cards are drawn. */
export async function openHome(page: Page, size: { height: number; width: number }) {
  await page.setViewportSize({ width: size.width, height: size.height })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(page.locator('[data-part="configure"]').first()).toBeVisible()
}
