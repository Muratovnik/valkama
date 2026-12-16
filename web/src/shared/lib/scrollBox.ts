export function scrollable(box: Element, axis: 'overflowX' | 'overflowY') {
  const overflow = getComputedStyle(box)[axis]
  return overflow === 'auto' || overflow === 'scroll'
}

export function scrollBox(element: Element | null, requireOverflow = false) {
  for (let box = element?.parentElement; box; box = box.parentElement) {
    if (scrollable(box, 'overflowY') && (!requireOverflow || box.scrollHeight > box.clientHeight))
      return box
  }
  return null
}
