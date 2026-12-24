/**
 * Why a group's main answer and «Put off…» wait for a finding, in «Needs my answer» (DESIGN.md, the group's
 * passage): the reason stands under the answers in a room held for it while the question waits,
 * so unticking every finding and ticking one again moves nothing under the answers and leaves
 * the question its height; given its room only while it stood, it moved what came next down and
 * up. With the choice of a day
 * open, the reason is said once, under its «Put off», which it keeps unavailable too: said under
 * the answers as well, the same sentence stood twice on one screen. At every width the layout
 * changes at, in both languages.
 */
import { expect } from '@playwright/test'

import { box } from './editorPage.ts'
import { openGroups, WORDS } from './questionGroupsPage.ts'
import { test } from './test.ts'
import { putOffPress } from './untilChoice.ts'

const WIDTHS = [320, 390, 620, 1024, 1280] as const

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} a group's reason to tick a finding moves nothing and is said once`, async ({
      page,
    }) => {
      const words = WORDS[locale]
      const { group } = await openGroups(page, { locale, width }, ['The group'])
      const { one: record, findings, answer } = group('The group')
      const height = async () => {
        const { height: tall } = await box(record)
        return tall
      }
      await expect(findings).toHaveCount(3)
      const reason = record.getByText(words.tickFirst, { exact: true }).filter({ visible: true })
      const untickAll = async () => {
        for (const box of await findings.all()) await box.uncheck()
      }

      // Every finding unticked: both answers wait, the reason says why, and the question keeps
      // its height.
      const ticked = await height()
      await expect(reason).toHaveCount(0)
      await untickAll()
      await expect(reason).toHaveCount(1)
      await expect(answer(words.approve(0))).toHaveAccessibleDescription(words.tickFirst)
      expect(Math.abs((await height()) - ticked)).toBeLessThanOrEqual(0.5)

      // One ticked again: the reason goes, and still nothing moves.
      await findings.first().check()
      await expect(reason).toHaveCount(0)
      expect(Math.abs((await height()) - ticked)).toBeLessThanOrEqual(0.5)

      // With the choice of a day open, the reason is said once, under «Put off», which both the
      // main answer and «Put off» name; the question stays as tall as it stood with the choice open.
      await answer(words.later).click()
      const putOff = putOffPress(record)
      await expect(putOff).toBeVisible()
      const opened = await height()
      await untickAll()
      await expect(reason).toHaveCount(1)
      await expect(putOff).toBeDisabled()
      await expect(putOff).toHaveAccessibleDescription(words.tickFirst)
      await expect(answer(words.approve(0))).toHaveAccessibleDescription(words.tickFirst)
      expect(Math.abs((await height()) - opened)).toBeLessThanOrEqual(0.5)
    })
