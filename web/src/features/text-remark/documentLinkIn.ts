import { resolveDocuments } from '@/shared/api/documentApi.ts'

/** A place of a document, linked to as a text of the document's own project writes it. */
interface LinkedDocument {
  link: string
  path: string
  project: string
}

/** The link, or the bare address where a path in a text of `space` leads to another project. */
export async function documentLinkIn(
  space: string,
  { link, path, project }: LinkedDocument,
): Promise<string> {
  try {
    const [found] = await resolveDocuments({ space }, [path], new AbortController().signal)
    const elsewhere =
      found?.status === 'missing' || (found?.status === 'file' && found.project !== project)
    return elsewhere ? `${project}: \`${path}\`` : link
  } catch {
    return link
  }
}
