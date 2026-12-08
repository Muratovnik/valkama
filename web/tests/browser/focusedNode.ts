/**
 * What the browser tells assistive technology of the focused element, read from Chrome's own
 * accessibility tree over CDP rather than worked out from the markup: its role, its name and its
 * description, each null where it has none.
 */
import type { Page } from '@playwright/test'

/** A value the tree gives, or null where it gives none or an empty one. */
const said = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

export async function focusedNode(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Accessibility.enable')
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.activeElement' })
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  await cdp.detach()
  const [node] = nodes
  return {
    role: said(node?.role?.value),
    name: said(node?.name?.value),
    description: said(node?.description?.value),
  }
}
