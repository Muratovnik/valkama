import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { namedSession } from '../support/sessionNames.ts'
import { serveTask } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { installLiveStreams, unfoldConversations } from './liveWorkPage.ts'
import { spaceRef, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const session = 'ac848f44-7286-429c-8dca-3a93aa4b34eb'
const title = 'Check the import plan'

async function start(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const decisions = decisionsDouble(
    decisionsBack(1, new Date(Date.now() - 60_000)).map((row) => ({
      ...row,
      item: { ...row.item, reference: workItemRef.reference, title: workItem.title },
      what: 'Check the import',
    })),
  )
  await installBackend(page, {
    decisions: (query) => decisions.read(query),
    sessionNames: [namedSession(session, { title })],
  })
  await serveTask(page)
  const streams = await installLiveStreams(page)
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: [{ id: 'one', kind: 'assistant', text: 'Read MAIN-264 before importing.' }],
      },
    }),
  )
  await page.goto(serializePlatformRoute({ module_id: 'decisions', scope: spaceScope }))
  const decision = page.getByRole('link', { name: 'Open card MAIN-264', exact: true })
  await expect(decision).toBeVisible()
  await streams.live(
    liveFrame([liveSpace(spaceRef.space_key, [], { sessions: [liveSession(session, { title })] })]),
  )
  await unfoldConversations(page, spaceRef.space_key)
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  return {
    decision,
    report: tabs.getByRole('tab', { name: /decisions/iu }),
    reader: tabs.getByRole('tab', { name: title }),
    live: page.locator(`[data-nav-session="${session}"]`),
  }
}

// Hold a real search result after its bytes arrive. Deliver it even on cancellation:
// the caller must discard it when the user has left the source.
async function hold(page: Page, link: Locator) {
  const gate = await page.evaluateHandle(() => {
    let release!: () => void
    const pause = new Promise<void>((resolve) => {
      release = resolve
    })
    let ready!: () => void
    const started = new Promise<void>((resolve) => {
      ready = resolve
    })
    const original = window.fetch.bind(window)
    let signal: AbortSignal | null | undefined
    window.fetch = async (...args) => {
      const response = await original(...args)
      const url = new URL(response.url)
      if (
        url.pathname !== '/api/modules/planning/search' ||
        url.searchParams.get('q') !== 'MAIN-264'
      )
        return response
      signal = args[1]?.signal
      const text = await response.text()
      window.fetch = original
      ready()
      await pause
      return new Response(text, { headers: response.headers, status: response.status })
    }
    return {
      started,
      finish() {
        release()
        return signal?.aborted
      },
    }
  })
  await link.click()
  await gate.evaluate(async (value) => value.started)
  return () => gate.evaluate((value) => value.finish())
}

test('a late decision reference yields to the conversation opened from the live list', async ({
  page,
}) => {
  const { decision, report, reader, live } = await start(page)
  const address = page.url()
  const finish = await hold(page, decision)
  await live.click()
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  expect(await finish()).toBe(true)
  await expect(page).toHaveURL(address)
  await report.click()
  const second = await hold(page, decision)
  await reader.press('Enter')
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  expect(await second()).toBe(true)
  await report.click()
  const deliver = await hold(page, decision)
  expect(await deliver()).toBe(false)
  await expect(page.getByRole('tab', { name: 'Overview', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('leaving a visible transcript in a split cancels its pending reference', async ({ page }) => {
  const { decision, report, reader, live } = await start(page)
  await live.click()
  await expect(reader).toBeVisible()
  await report.click()
  await page.getByRole('button', { name: 'Arrange the selected tab' }).click()
  await page.getByRole('menuitem', { name: `Show ${title} on the right` }).click()
  const link = page.getByRole('link', { name: 'MAIN-264', exact: true })
  await expect(link).toBeVisible()
  await expect(decision).toBeVisible()
  const finish = await hold(page, link)
  await report.click()
  expect(await finish()).toBe(true)
  await expect(decision).toBeVisible()
  await expect(link).toBeVisible()
  const second = await hold(page, link)
  await page.keyboard.press('F6')
  await expect(
    page
      .locator('[data-workspace-panel]:focus-within')
      .getByRole('link', { name: 'Open card MAIN-264' }),
  ).toBeVisible()
  expect(await second()).toBe(true)
  const deliver = await hold(page, link)
  expect(await deliver()).toBe(false)
  await expect(page.getByRole('tab', { name: 'Overview', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})
