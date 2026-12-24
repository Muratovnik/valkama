import { DocumentRefusal, readDocument, resolveDocuments } from '@/shared/api/documentApi.ts'
import { inlineWords, parseRichDocument } from '@/shared/lib/richText.ts'
import type { RichDocument } from '@/shared/lib/richText.ts'
import { documentParts, sourceDocument, suffixTarget } from '@/shared/lib/textReferences.ts'

/** Only a Markdown file with a recognized section can be checked. */
export function planSection(source: string) {
  const reference = sourceDocument(source)
  if (!reference) return null
  const { paths, suffix } = documentParts(reference)
  const target = suffixTarget(suffix)
  const path = paths[0]
  return path && /\.(?:md|markdown)$/iu.test(path) && target?.kind === 'anchor'
    ? { path, anchor: target.id }
    : null
}

type Section = NonNullable<ReturnType<typeof planSection>>

/** Resolve with the card's space and read only the document identity confirmed by the server. */
export async function checkPlanSection(
  section: Section,
  space: string | undefined,
  signal: AbortSignal,
) {
  if (!space) return 'projectUnavailable'
  try {
    const [file] = await resolveDocuments({ space }, [section.path], signal)
    if (!file || file.status === 'space_unbound') return 'projectUnavailable'
    if (file.status === 'missing') {
      // A registered project can be on a drive that is offline. The missing path alone
      // cannot distinguish that from an accessible project whose document moved.
      const [root] = await resolveDocuments({ space }, ['.'], signal)
      return root?.status === 'directory' ? 'fileMissing' : 'projectUnavailable'
    }
    if (file.status === 'ambiguous') return 'fileAmbiguous'
    if (file.status !== 'file' || !file.markdown) return 'unavailable'
    const document = await readDocument(file.project, file.relative, signal)
    return matchAnchor(
      parseRichDocument(document.markdown, { base: document.path }),
      section.anchor,
    ).status
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DocumentRefusal && error.code === 'project_unknown')
      return 'projectUnavailable'
    if (error instanceof DocumentRefusal && error.code === 'not_found') return 'fileMissing'
    return 'unavailable'
  }
}

export function matchAnchor({ blocks }: RichDocument, id: string) {
  const name = id.startsWith('kb:') ? id : id.toLowerCase()
  let first = -1
  for (const [index, block] of blocks.entries()) {
    for (const anchor of block.anchors) {
      if (anchor !== name) continue
      if (first !== -1) return { status: 'repeated', first: -1 } as const
      first = index
    }
  }
  return { status: first === -1 ? 'missing' : 'found', first } as const
}

/** The section a block of a document stands in: what names it, and the plan anchors over it. */
export interface DocumentSection {
  /** The nearest anchor over the block, a `kb:` one before a heading's own; empty for none. */
  anchor: string
  heading: string
  /** The `kb:` anchors of the sections round the block, the nearest first. */
  plan: string[]
}

/**
 * A heading's section runs to the next heading as high as it or higher, so going back from the
 * block only a heading higher than the last one taken is a section round it. An anchor that
 * stands on other text covers what follows it up to the next heading.
 */
export function sectionAt({ blocks }: RichDocument, index: number): DocumentSection {
  const plan: string[] = []
  let anchor = ''
  let heading = ''
  let inside = Number.POSITIVE_INFINITY
  for (let at = Math.min(index, blocks.length - 1); at >= 0; at--) {
    const { anchors, block } = blocks[at]
    const level = block.kind === 'heading' ? block.level : null
    if (level === null ? inside !== Number.POSITIVE_INFINITY : level >= inside) continue
    const marks = anchors.filter((name) => name.startsWith('kb:'))
    plan.push(...marks)
    anchor ||= marks.at(0) ?? anchors.at(0) ?? ''
    if (block.kind !== 'heading') continue
    heading ||= inlineWords(block.children).trim()
    inside = block.level
  }
  return { anchor: plan.at(0) ?? anchor, heading, plan }
}
