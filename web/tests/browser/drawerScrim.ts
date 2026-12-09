import type { Page } from '@playwright/test'

/** Click the part of the scrim between the work rail and the open end drawer. */
export async function clickDrawerScrim(page: Page) {
  const scrim = page.locator('.overlay-layer-drawer [data-overlay-scrim]')
  const position = await scrim.evaluate((node) => {
    const rail = document.querySelector('.app-nav-shell')
    const drawer = node.parentElement?.querySelector('.overlay-surface-drawer')
    if (!rail || !drawer) throw new Error('Expected the work rail and its adjacent drawer')

    const bounds = node.getBoundingClientRect()
    const left = Math.max(bounds.left, rail.getBoundingClientRect().right)
    const right = Math.min(bounds.right, drawer.getBoundingClientRect().left)
    const x = (left + right) / 2
    const y = (bounds.top + bounds.bottom) / 2
    if (left >= right || document.elementFromPoint(x, y) !== node) {
      throw new Error('Expected a clickable scrim between the work rail and the drawer')
    }

    return { x: x - bounds.left, y: y - bounds.top }
  })
  await scrim.click({ position })
}
