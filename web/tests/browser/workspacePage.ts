import type { Page } from '@playwright/test'

// A tab keeps its surface mounted when another occupies its place. These
// single-pane journeys follow the one workspace panel the reader can see.
export const visibleWorkspace = (page: Page) => page.locator('[role="tabpanel"][data-key]:visible')

/** In a single pane, a hidden tab can still hold its own inspector and draft. */
export const visibleCard = (page: Page) => page.locator('[data-workspace-card]:visible')

/** In a workspace with one open card, its tab owns the way out. */
export const cardTabClose = (page: Page) =>
  page
    .locator('[data-workspace-tabs]')
    .getByRole('button', { name: /^(?:Close|Закрыть) MAIN-\d+/u })
