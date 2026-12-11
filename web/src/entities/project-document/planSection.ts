import { DocumentRefusal, readDocument, resolveDocuments } from '@/shared/api/documentApi.ts'
import { parseRichDocument } from '@/shared/lib/richText.ts'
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
    return matchAnchor(document.markdown, document.path, section.anchor)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DocumentRefusal && error.code === 'project_unknown')
      return 'projectUnavailable'
    if (error instanceof DocumentRefusal && error.code === 'not_found') return 'fileMissing'
    return 'unavailable'
  }
}

function matchAnchor(markdown: string, path: string, anchorId: string) {
  const { blocks } = parseRichDocument(markdown, { base: path })
  let matches = 0
  for (const block of blocks) {
    for (const anchor of block.anchors) {
      if (anchor !== anchorId) continue
      if (++matches > 1) return 'repeated'
    }
  }
  return matches ? 'found' : 'missing'
}
