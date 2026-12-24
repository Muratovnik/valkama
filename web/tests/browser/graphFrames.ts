/**
 * The graph's frames by what a reader sees of their work, off the hook `GraphFrame` documents
 * (`data-fold`) and never off how a folded frame is styled.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/** `open`: its work is drawn; `folded`: the header alone, with work or without; `holding`: work a press away. */
type FrameFold = 'folded' | 'holding' | 'open'

const FOLDS: Readonly<Record<FrameFold, string>> = {
  open: '[data-frame][data-fold="open"]',
  folded: '[data-frame]:is([data-fold="folded"], [data-fold="bare"])',
  holding: '[data-frame][data-fold="folded"]',
}

/** The selector of the frames that stand so, for a query that goes on inside one. */
export const framesThat = (fold: FrameFold) => FOLDS[fold]

/** This frame shows its header alone. */
export const expectFolded = (frame: Locator) =>
  expect(frame).toHaveAttribute('data-fold', /^(?:folded|bare)$/u)

/** This frame shows its work. */
export const expectOpen = (frame: Locator) => expect(frame).toHaveAttribute('data-fold', 'open')
