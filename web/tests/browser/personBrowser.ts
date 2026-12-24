import type { Page } from '@playwright/test'

/**
 * Makes the page's browser answer as a person's does, `navigator.webdriver` false, for a spec
 * that reads which openings the page reports: a driven browser reports none. Before `goto`.
 */
export async function asPersonsBrowser(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })
  })
}
