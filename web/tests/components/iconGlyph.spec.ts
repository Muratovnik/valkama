import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { h } from 'vue'
import type { Component, VNode } from 'vue'

/**
 * A glyph drawn as a plain element is the element the icon's own component
 * draws: the same attributes and the same strokes, whatever the key, size and
 * stroke, so nothing about it can drift from the package it comes from.
 */
import { Bug, ChevronUp, ListChecks, Shapes, User } from '@lucide/vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { iconGlyph } from '@/shared/ui/iconGlyph.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const html = (draw: () => VNode) => mount({ render: draw }).html()

/** A glyph's strokes alone: its classes name the icon, and the shape is what a reader sees. */
const shape = (name: string) =>
  mount({ render: () => iconGlyph(name) }).get('svg').element.innerHTML

/** The sources, from `web/`, where the suite runs: this environment's own URL is not a file. */
const SRC = path.resolve(process.cwd(), 'src')

/** Every icon name a `VIcon` in the sources spells out, with the files that spell it. */
function writtenNames(): Map<string, string[]> {
  const names = new Map<string, string[]>()
  for (const file of fs.readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.vue')) continue
    const text = fs.readFileSync(path.join(SRC, file), 'utf8')
    for (const [element] of text.matchAll(/<VIcon\b[^>]*>/gu))
      for (const [, name] of element.matchAll(/(?<![\w:-])name="([a-z][\da-z-]*)"/gu))
        names.set(name, [...(names.get(name) ?? []), file])
  }
  return names
}

/** Where a `transform` puts a shape: its move and its one scale, however the numbers are written. */
function placement(transform = '') {
  const moved = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/u.exec(transform)
  const scaled = /scale\(\s*(-?[\d.]+)\s*\)/u.exec(transform)
  return {
    x: Number(moved?.[1] ?? 0),
    y: Number(moved?.[2] ?? 0),
    scale: Number(scaled?.[1] ?? 1),
  }
}

describe('a glyph drawn as a plain element', () => {
  it.each<[string, Component]>([
    ['kind-bug', Bug],
    ['priority-high', ChevronUp],
    ['steps', ListChecks],
    ['holder', User],
    ['no-such-icon', Shapes],
  ])('draws %s as its component does', (name, icon) => {
    expect(html(() => iconGlyph(name, { class: 'facet-glyph', size: 14, strokeWidth: 2 }))).toBe(
      html(() =>
        h(icon, { 'class': 'facet-glyph', 'size': 14, 'stroke-width': 2, 'aria-hidden': 'true' }),
      ),
    )
  })

  // An unknown key draws the generic glyph on purpose, for a module's manifest; a name
  // written in the sources is not one, and the generic glyph there is a lost icon. The
  // registry once dropped `external-link` while a button still named it.
  it('draws every name the sources write with a glyph of its own', () => {
    const generic = html(() => iconGlyph('no-such-icon'))
    const names = writtenNames()
    expect(names.size).toBeGreaterThan(10)
    const lost = [...names].filter(([name]) => html(() => iconGlyph(name)) === generic)
    expect(lost).toEqual([])
  })

  // A misnamed icon must not read as what a session is doing: the generic glyph was once the
  // asking sign's own question in a ring.
  it('draws an unknown key as none of a session’s signs', () => {
    const generic = shape('no-such-icon')
    for (const sign of ['working', 'asks', 'waiting', 'held', 'quiet'])
      expect(shape(`session-${sign}`), sign).not.toBe(generic)
  })

  // The vendors allow neither a redrawn nor a recoloured mark, so what is drawn is the published
  // file, byte for byte, whole and in its own proportions. The sums are of the vendors' archives.
  // The field is the 20 units from 2 to 22 a Lucide outline keeps clear.
  it.each([
    ['cursor', 'cd0e3e5d8991a4cdd4577f8896cd063105207665165c73e25a1ff918dd367eb7'],
    ['vscode', '4ef4077d35718ae78184902b3b763281c97b0ff46f2b5a36c10c5c5189ed027f'],
  ])('draws the %s mark as its vendor publishes it, in the outlines field', (name, sum) => {
    const shapes = mount({ render: () => iconGlyph(name, { size: 24 }) })
      .get('svg')
      .findAll('*')
    expect(shapes.map((shape) => shape.element.tagName)).toEqual(['image'])
    const { href = '', ...placed } = shapes[0]?.attributes() ?? {}
    expect(placed).toEqual({ x: '2', y: '2', width: '20', height: '20' })
    const file = decodeURIComponent(href.replace('data:image/svg+xml,', ''))
    expect(createHash('sha256').update(file).digest('hex')).toBe(sum)
  })

  it('draws the codex mark in the glyph colour, on the whole square', () => {
    const shapes = mount({ render: () => iconGlyph('codex', { size: 24 }) })
      .get('svg')
      .findAll('path')
    expect(shapes).toHaveLength(3)
    for (const shape of shapes) {
      expect(shape.attributes('fill')).toBe('currentColor')
      expect(shape.attributes('stroke')).toBe('none')
      expect(placement(shape.attributes('transform'))).toEqual({ x: 0, y: 0, scale: 1.2 })
    }
  })

  it('keeps the host class and the defaults of the component that wraps it', () => {
    const svg = mount(VIcon, { props: { name: 'kind-bug' }, attrs: { class: 'note-icon' } }).get(
      'svg',
    )
    expect(svg.classes()).toContain('note-icon')
    expect(svg.attributes('width')).toBe('20')
    expect(svg.attributes('stroke-width')).toBe('1.8')
  })
})
