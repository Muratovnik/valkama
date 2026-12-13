import type { Page } from '@playwright/test'

/** In a single pane, a hidden tab can still hold its own inspector and draft. */
export const visibleCard = (page: Page) => page.locator('[data-workspace-card]:visible')
