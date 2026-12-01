import { defineComponent, h, ref, withDirectives } from 'vue'

/**
 * Where a text may break (`slashBreaks.ts`): after each `/` unless it is given other characters,
 * then after each of those, and never after the last character. Drawn by the directive, the text
 * stays the text as written, character for character, and is drawn again when either it or the
 * characters change.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { SLASH_BREAK, slashNodes, slashPieces, vSlashBreaks } from '@/shared/ui/slashBreaks.ts'

const TOOL = 'mcp:claude_ai/get_work_item'

describe('the pieces a text breaks into', () => {
  it('ends every piece but the last at a `/` when given no characters', () => {
    expect(slashPieces('loading/empty/error')).toEqual(['loading/', 'empty/', 'error'])
    expect(slashPieces(TOOL)).toEqual(['mcp:claude_ai/', 'get_work_item'])
  })

  it('ends every piece but the last at any of the characters it is given', () => {
    expect(slashPieces(TOOL, ':/_')).toEqual(['mcp:', 'claude_', 'ai/', 'get_', 'work_', 'item'])
    // Given other characters, a `/` is not among them unless named.
    expect(slashPieces('a/b_c', '_')).toEqual(['a/b_', 'c'])
  })

  it('keeps a text whole that has none of them, or ends in one, or is empty', () => {
    expect(slashPieces('Bash')).toEqual(['Bash'])
    expect(slashPieces('path/')).toEqual(['path/'])
    expect(slashPieces('a//b')).toEqual(['a/', '/', 'b'])
    expect(slashPieces('')).toEqual([''])
    expect(slashPieces('a_b', '')).toEqual(['a_b'])
  })

  it('draws a span of the break class for each piece but the last', () => {
    const nodes = slashNodes(TOOL, ':/_')
    expect(nodes).toHaveLength(6)
    const spans = nodes.slice(0, -1).filter((node) => typeof node !== 'string')
    expect(spans.map((span) => [span.className, span.textContent])).toEqual(
      ['mcp:', 'claude_', 'ai/', 'get_', 'work_'].map((piece) => [SLASH_BREAK, piece]),
    )
    expect(nodes.at(-1)).toBe('item')
  })
})

/** A span the directive draws `text` in, after `after` when it is given. */
function host(text: string, after?: string) {
  const shown = ref(text)
  const breaks = ref(after)
  const wrapper = mount(
    defineComponent({
      render: () =>
        withDirectives(h('span', { class: 'name' }), [
          breaks.value === undefined
            ? [vSlashBreaks, shown.value]
            : [vSlashBreaks, shown.value, breaks.value],
        ]),
    }),
  )
  return { breaks, shown, wrapper }
}

/** The pieces drawn to break after. */
const pieces = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll(`.${SLASH_BREAK}`).map((span) => span.text())

describe('the directive', () => {
  it('breaks after each `/` when given no argument', () => {
    const { wrapper } = host(TOOL)
    expect(pieces(wrapper)).toEqual(['mcp:claude_ai/'])
    expect(wrapper.text()).toBe(TOOL)
  })

  it('breaks after each character its argument names, the text as written', () => {
    const { wrapper } = host(TOOL, ':/_')
    expect(pieces(wrapper)).toEqual(['mcp:', 'claude_', 'ai/', 'get_', 'work_'])
    expect(wrapper.text()).toBe(TOOL)
  })

  it('draws again when the text or the characters change', async () => {
    const { breaks, shown, wrapper } = host(TOOL, ':/_')
    breaks.value = '/'
    await wrapper.vm.$nextTick()
    expect(pieces(wrapper)).toEqual(['mcp:claude_ai/'])
    shown.value = 'a/b/c'
    await wrapper.vm.$nextTick()
    expect(pieces(wrapper)).toEqual(['a/', 'b/'])
    expect(wrapper.text()).toBe('a/b/c')
  })
})
