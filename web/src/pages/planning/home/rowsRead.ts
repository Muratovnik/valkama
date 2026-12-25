import { scrollBox } from '@/shared/lib/scrollBox.ts'

/**
 * How the reader stands to a list told from its newest row, asked before a read: whether they
 * are among its rows, by the pointer or past its start, and how many of the rows are not yet
 * below the page's edge.
 */
export function rowsRead(list: HTMLElement | null) {
  const box = scrollBox(list)
  if (!list || !box?.clientHeight) return { among: false, seen: 0 }
  const { bottom, top } = box.getBoundingClientRect()
  return {
    among: list.matches(':hover') || list.getBoundingClientRect().top < top,
    seen: Array.from(list.children).filter((row) => row.getBoundingClientRect().top < bottom)
      .length,
  }
}
