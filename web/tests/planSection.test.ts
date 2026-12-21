import { beforeEach, describe, expect, it, vi } from 'vitest'

import { checkPlanSection, planSection } from '@/entities/project-document/planSection.ts'

import { readDocument, resolveDocuments } from '@/shared/api/documentApi.ts'
import { parseRichDocument } from '@/shared/lib/richText.ts'

import anchorSamples from './fixtures/kb-anchor-samples.json'

vi.mock('@/shared/api/documentApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/documentApi.ts')>()),
  resolveDocuments: vi.fn(),
  readDocument: vi.fn(),
}))

const path = 'docs/plan.md'
const section = { path, anchor: 'kb:step' }
const file = { status: 'file', project: 'demo', relative: 'plan.md', path, markdown: true } as const
const signal = new AbortController().signal

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveDocuments).mockResolvedValue([file])
})

describe('a plan section named by a work item', () => {
  it('only offers a check for a Markdown section', () => {
    expect(planSection(`${path}#kb:step`)).toEqual(section)
    for (const text of ['telephone conversation', 'plan.md', `${path}:22`, 'code.ts#place']) {
      expect(planSection(text)).toBeNull()
    }
  })

  it.each([
    ['## Steps', 'Steps', 'found'],
    ['## Steps', 'steps', 'found'],
    ['## Steps\n\n<!-- kb:step -->\n\nDo this.', 'kb:step', 'found'],
    ['## Steps\n\n## Steps', 'steps-1', 'found'],
    ['## Moved\n\n```md\n<!-- kb:step -->\n```', 'kb:step', 'missing'],
    ['<!-- kb:step -->\n\nOne\n\n<!-- kb:step -->\n\nTwo', 'kb:step', 'repeated'],
  ] as const)('checks anchors as the viewer reads them', async (markdown, anchor, result) => {
    vi.mocked(readDocument).mockResolvedValue({
      markdown,
      path: file.relative,
      project: file.project,
      modified_at: '',
      size: markdown.length,
      revision: '0123456789abcdef',
    })
    await expect(checkPlanSection({ path, anchor }, 'known-space', signal)).resolves.toBe(result)
    expect(resolveDocuments).toHaveBeenCalledWith({ space: 'known-space' }, [path], signal)
    expect(readDocument).toHaveBeenCalledWith(file.project, file.relative, signal)
  })

  // The server's get_plan_section holds the same table, so the check and the tool agree.
  it.each(anchorSamples.rows)('finds the kb: anchors $about', ({ markdown, anchors }) => {
    const { blocks } = parseRichDocument(markdown, { base: path })
    const found = blocks.flatMap((block) => block.anchors.filter((id) => id.startsWith('kb:')))
    expect(found).toEqual(anchors)
  })

  it('keeps an unavailable project or refused path distinct from a missing anchor', async () => {
    await expect(checkPlanSection(section, undefined, signal)).resolves.toBe('projectUnavailable')
    expect(resolveDocuments).not.toHaveBeenCalled()
    vi.mocked(resolveDocuments).mockResolvedValue([{ path, status: 'space_unbound' }])
    await expect(checkPlanSection(section, 'unbound', signal)).resolves.toBe('projectUnavailable')
    vi.mocked(resolveDocuments).mockResolvedValue([
      { path, status: 'refused', code: 'outside_root' },
    ])
    await expect(checkPlanSection(section, 'known', signal)).resolves.toBe('unavailable')
    vi.mocked(resolveDocuments)
      .mockResolvedValueOnce([{ path, status: 'missing' }])
      .mockResolvedValueOnce([{ path: '.', status: 'directory', project: 'demo', relative: '.' }])
    await expect(checkPlanSection(section, 'known', signal)).resolves.toBe('fileMissing')
    vi.mocked(resolveDocuments).mockResolvedValue([{ path, status: 'missing' }])
    await expect(checkPlanSection(section, 'offline', signal)).resolves.toBe('projectUnavailable')
    vi.mocked(resolveDocuments).mockResolvedValue([{ path, status: 'ambiguous' }])
    await expect(checkPlanSection(section, 'known', signal)).resolves.toBe('fileAmbiguous')
    expect(readDocument).not.toHaveBeenCalled()
  })
})
