import { expect } from '@playwright/test'

import { openPanel, pageAt } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openBoard, openList, serve } from './boardPage.ts'
import { test } from './test.ts'

test('opening the board without a backend fixture fails before navigation', async ({ page }) => {
  const started = performance.now()
  await expect(openBoard(page)).rejects.toThrow('openBoard requires installBackend(page)')
  console.log(`Missing board fixture diagnosed in ${(performance.now() - started).toFixed(2)} ms`)
  expect(page.url()).toBe('about:blank')
})

test('extra board routes still need the platform backend fixture', async ({ page }) => {
  await expect(serve(page)).rejects.toThrow('board serve requires installBackend(page)')
  expect(page.url()).toBe('about:blank')
})

test('board routes refuse a conflicting space before navigation', async ({ page }) => {
  await installBackend(page, { space: (model) => model })
  await expect(serve(page)).rejects.toThrow(
    'board serve cannot add its fixture to installBackend({ space })',
  )
  expect(page.url()).toBe('about:blank')
})

test('board rows are added to the backend Planning read', async ({ page }) => {
  const backend = await installBackend(page)
  await serve(page)
  await openBoard(page)
  await expect(page.getByText('Persist the order of a column', { exact: true })).toBeVisible()
  expect(backend.platformReads.some((read) => read.startsWith('/api/planning?'))).toBe(true)
})

test('list and Analytics navigation name a missing backend fixture', async ({ page }) => {
  await expect(openList(page)).rejects.toThrow('openList requires installBackend(page)')
  await expect(openPanel(page, pageAt())).rejects.toThrow('openPanel requires installBackend(page)')
  expect(page.url()).toBe('about:blank')
})
