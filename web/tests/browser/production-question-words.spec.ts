/**
 * The words of the questions Valkama asks, in «Needs my answer» and on the card, at a phone's,
 * a narrow and a desktop width, in both languages (DESIGN.md, the kinds of question): a cancel
 * says that an agent asks for it and a return that its time has come, their answers are named by
 * what each does, in the list and on the card, and they say neither the number nor the title that
 * the head over them shows. However long the card's title and the agent's reason, what is asked
 * stands in sight without «Show all».
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { firstOnShow, openRequests } from './inboxPage.ts'
import { workItemRef } from './planningFixtures.ts'
import { ofPurpose } from './questionKindsPage.ts'
import { openQuestion } from './questionPage.ts'
import { answersOf } from './requestRow.ts'
import { test } from './test.ts'

const WIDTHS = [390, 620, 1280] as const
const LOCALES = ['ru', 'en'] as const
type Locale = (typeof LOCALES)[number]

/** The longest title a card takes, and a reason of five sentences. */
const TITLE =
  `Экспорт карточек в таблицу пишет каждое поле, ${'и длинное название переносится '.repeat(6)}`
    .slice(0, 200)
    .trim()
const REASON =
  'The same export is done in another task, where every field is written. What is left here is a draft nobody will finish. The session that filed it ended a week ago and its branch is gone. Two of its steps were moved to that task with their comments, and the third one was about a format nobody uses any more. Nothing else points to it, and no session holds it.'
const REFERENCE = workItemRef.reference

const QUESTIONS = {
  cancel: () =>
    ofPurpose('cancel', {
      title: TITLE,
      prompt: `An agent cancels ${REFERENCE}, filed outside its own work: ${TITLE}. Its reason: ${REASON} Cancel it, or keep it.`,
      prompt_message: {
        key: 'cancel_asked',
        values: {
          reference: REFERENCE,
          point: 'cancel_outside',
          title: TITLE,
          reason: REASON,
          sessions_asked: false,
          objections: [],
          unanswered: [],
        },
      },
    }),
  return: () =>
    ofPurpose('return', {
      title: TITLE,
      prompt: `${REFERENCE} was put off until 3 new comments; that has come. Do it, put it off again, or drop it.`,
      prompt_message: {
        key: 'put_off_came',
        values: { reference: REFERENCE, until: null, item: null, comments: 3 },
      },
    }),
} satisfies Record<string, () => InputRequestEntry>

/** The answers of each question in the words of its buttons, and what it asks. */
const WORDS: Record<Locale, Record<keyof typeof QUESTIONS, { answers: string[]; ask: string }>> = {
  ru: {
    cancel: {
      answers: ['Одобрить: отменить (2)', 'Не отменять'],
      ask: 'Агент просит отменить эту работу, заведённую вне его собственной.',
    },
    return: {
      answers: ['Взять в работу', 'Отложить снова', 'Не делать'],
      ask: 'Отложено до 3 новых комментариев, и они появились. Что делать дальше?',
    },
  },
  en: {
    cancel: {
      answers: ['Approve: cancel (2)', 'Don’t cancel'],
      ask: 'An agent asks to cancel this work, filed outside its own.',
    },
    return: {
      answers: ['Take it on', 'Put off again', 'Don’t do'],
      ask: 'Put off until 3 new comments, and they have come. What next?',
    },
  },
}

/** What a question's words are checked against: its answers and ask, and its agent's reason. */
type Expected = {
  /** The prompt carries the agent's reason. */
  reasoned: boolean
  words: { answers: string[]; ask: string }
}

async function checkWords(block: Locator, expected: Expected) {
  const answers = answersOf(block)
  const { words, reasoned } = expected
  await block.scrollIntoViewIfNeeded()
  await expect(answers).toHaveCount(words.answers.length)
  for (const [index, word] of words.answers.entries())
    await expect(answers.nth(index)).toHaveAccessibleName(word)
  const prompt = block.locator('.request-prompt')
  await expect(prompt).toContainText(words.ask)
  await expect(prompt).not.toContainText(TITLE)
  await expect(prompt).not.toContainText(REFERENCE)
  // The words stand whole, with nothing to press for the rest of them.
  if (reasoned) await expect(prompt).toContainText(REASON)
  await expect(prompt.getByRole('button')).toHaveCount(0)
  expect(await prompt.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThan(1)
}

async function openList(page: Page) {
  await page.keyboard.press('Escape')
  return firstOnShow(await openRequests(page))
}

for (const locale of LOCALES)
  for (const width of WIDTHS)
    for (const name of ['cancel', 'return'] as const) {
      const expected = { words: WORDS[locale][name], reasoned: name === 'cancel' }

      test(`at ${width}px in ${locale} the ${name} question names its answers as they are pressed`, async ({
        page,
      }) => {
        await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
        await page.setViewportSize({ width, height: 900 })
        const { card, drawer } = await openQuestion(page, [QUESTIONS[name]()])
        await checkWords(card, expected)
        const section = await openList(page)
        await expect(drawer).toHaveCount(0)
        const block = section.locator('.request-card')
        await expect(block).toHaveCount(1)
        await checkWords(block, expected)
      })
    }
