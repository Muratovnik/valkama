import type { Locator } from '@playwright/test'

/** Where the first letters of each element's words are drawn. */
export function wordsLeft(locator: Locator): Promise<number[]> {
  return locator.evaluateAll((nodes) =>
    nodes.map((node) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      let text = walker.nextNode()
      while (text && !text.textContent?.trim()) text = walker.nextNode()
      if (!text) return Number.NaN
      const range = document.createRange()
      range.selectNodeContents(text)
      return range.getClientRects()[0]?.left ?? Number.NaN
    }),
  )
}
