/**
 * The harness page for what focus on a control shows of the hints it holds (`focusDetailsOf`), in
 * the page's language: a control before them; a press that holds details and a name and cuts no
 * words; a link laid out as a side panel's row, a state's mark with a detail, then a goal and a
 * title, both cut, with «›» between; and a press that cuts its title and holds no detail.
 */
import { h, withDirectives } from 'vue'
import type { VNode } from 'vue'

import { i18n } from '@/shared/i18n/index.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import TooltipHost from '@/shared/ui/TooltipHost.vue'

import { JOIN_WORDS } from './hintsJoinWords.ts'

/** One line, cut with an ellipsis where its box is narrower than its words. */
const CUT = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0'

const hinted = (node: VNode, value: unknown, kind: 'clipped' | 'detail' | 'name') =>
  withDirectives(node, [[vTooltip, value, undefined, { [kind]: true }]])

export const hintsJoinSurface = () => {
  const words = JOIN_WORDS[i18n.global.locale.value === 'en' ? 'en' : 'ru']
  return h('main', { style: 'padding: 24px; display: grid; gap: 16px; justify-items: start' }, [
    h('button', { 'type': 'button', 'data-case': 'before' }, words.before),
    h('button', { 'type': 'button', 'data-case': 'details', 'style': 'display: flex; gap: 8px' }, [
      h('span', words.spend),
      hinted(h('span', { 'data-case': 'pace' }, '1 h'), words.pace, 'detail'),
      hinted(
        h('span', { 'data-case': 'trend', 'aria-hidden': 'true' }, '↑'),
        words.trend,
        'detail',
      ),
      hinted(h('span', { 'data-case': 'mark' }, '!'), words.mark, 'name'),
    ]),
    h(
      'a',
      {
        'href': '#row',
        'data-case': 'row',
        'style': 'display: flex; gap: 6px; width: 240px; color: inherit; text-decoration: none',
      },
      [
        hinted(h('span', { 'data-case': 'state' }, '●'), words.state, 'detail'),
        hinted(
          h('span', { 'data-case': 'goal', 'style': `${CUT}; flex: 0 1 40%` }, words.goal),
          words.goal,
          'clipped',
        ),
        h('span', { 'aria-hidden': 'true' }, '›'),
        hinted(
          h('span', { 'data-case': 'title', 'style': `${CUT}; flex: 1 1 0` }, words.title),
          words.title,
          'clipped',
        ),
      ],
    ),
    h(
      'button',
      { 'type': 'button', 'data-case': 'cut-only', 'style': 'width: 180px; display: flex' },
      [
        hinted(
          h('span', { 'data-case': 'cut-title', 'style': CUT }, words.cut),
          words.cut,
          'clipped',
        ),
      ],
    ),
    h(TooltipHost),
  ])
}
