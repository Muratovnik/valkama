import { usePreferredReducedMotion } from '@vueuse/core'

/** Where something stands on the window. */
export type Spot = Pick<DOMRectReadOnly, 'left' | 'top'>

/** The tokens of a motion a script runs, as the element's own styles give them. */
export function motionOf(
  node: Element,
  duration: '--duration-quick' | '--duration-surface' = '--duration-surface',
) {
  const style = getComputedStyle(node)
  return {
    duration: Number.parseFloat(style.getPropertyValue(duration)) * 1000,
    easing: style.getPropertyValue('--ease-out'),
  }
}

/**
 * Moves what already stands in its new place there from where the reader last saw it. Only a
 * transform changes, so nothing is laid out again and the element is where it will be for
 * everything that asks. `from` is read before the change, so a second change on the way goes on
 * from the place on the screen. Under a preference for less motion it does nothing: a script's
 * animation is not the stylesheet's, whose rule does not reach it.
 */
export function useGlide() {
  const motion = usePreferredReducedMotion()
  const moving = new WeakMap<Element, Animation>()
  return (node: HTMLElement | null | undefined, from: Spot | null | undefined) => {
    if (!node?.animate || !from || motion.value === 'reduce') return
    moving.get(node)?.cancel()
    const to = node.getBoundingClientRect()
    const [across, down] = [from.left - to.left, from.top - to.top]
    if (across === 0 && down === 0) return
    moving.set(
      node,
      // Over its neighbours on the way, where it is an item of a grid, and over what of theirs
      // stands one step up.
      node.animate(
        [
          { transform: `translate(${across}px, ${down}px)`, zIndex: 2 },
          { transform: 'none', zIndex: 2 },
        ],
        motionOf(node),
      ),
    )
  }
}
