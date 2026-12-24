/** Waits on what the page moves. */
import type { Page } from '@playwright/test'

/** Until nothing on the page moves but the signs of work under way, whose turning never ends. */
export const movesEnded = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        ({ effect, playState }) =>
          playState !== 'running' || effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  )
