/** The conversations of the busy frame on a page, and the feed one of them opens. */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { busyFrame } from '../support/liveFrame.ts'
import { rowName, taskRow } from './liveWorkPage.ts'
import type { LiveStreams } from './liveWorkPage.ts'

/** The task of the busy frame a spec presses, by the name its row says. */
export const reviewRow = (page: Page) =>
  rowName(taskRow(page, 'MAIN-12'), 'Answer a review in one form')

export async function shown(page: Page, streams: LiveStreams) {
  // The frame first: a space's stream is sent it as it opens, and the stream the shell started
  // with closes then.
  await streams.live(busyFrame())
  await expect.poll(() => streams.open()).toHaveLength(1)
  await expect(reviewRow(page)).toBeVisible()
}

/** A transcript that says whose it is. */
export const serveTranscripts = (page: Page) =>
  page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        entries: [
          {
            id: 'sample',
            kind: 'assistant',
            text: new URL(route.request().url()).searchParams.get('session_id'),
          },
        ],
        skipped: 0,
        before: null,
        after: '',
        live: false,
      },
    }),
  )

/** The conversation's feed on show: the scrolling part of its region. */
export const feed = (page: Page) =>
  page
    .getByRole('region', { name: 'Conversation', exact: true })
    .and(page.locator('[data-overlay-scroller]'))
