/**
 * What a person or an agent wrote is drawn as the Markdown it is, by `RichText`.
 *
 * One parser read every text and still a recommendation, a closing report, an unsent answer and
 * a memory record stood as raw paragraphs that kept their line breaks (`pre-wrap`), with the
 * asterisks and backticks of their lists showing, beside the same words drawn as text in the
 * next panel. Keeping line breaks is for what is not prose: a command's output, a patch, a file's
 * lines (the interface's own lines, a hint's, are `pre-line`). A place that shows one is
 * registered below by file, with what it shows; a registered one that is gone is refused too, so
 * the register says what the tree holds.
 */
export const RAW_TEXTS = new Map([
  ['entities/work-item/components/ReviewNoteBundle.vue', 'the lines of a file a note is about'],
  ['entities/work-item/components/ReviewPatchLines.vue', 'the lines of a patch'],
  ['features/session-open/TranscriptDetail.vue', "a call's input and output"],
  [
    'features/session-open/TranscriptMessage.vue',
    'a message as the client recorded it, on request',
  ],
  ['widgets/work-item-inspector/components/CommitChanges.vue', 'the lines of a patch'],
  ['widgets/work-item-inspector/components/CommitVersions.vue', "Git's own record of a commit"],
  ['widgets/work-item-inspector/components/InspectorWatches.vue', "a watch's script's output"],
])

const KEPT = /white-space(?:-collapse)?\s*:\s*(?:pre-wrap|break-spaces)\b/u

export function scanRawTexts(sources, registered = RAW_TEXTS) {
  const violations = []
  const gone = new Set(registered.keys())
  for (const { file, source } of sources) {
    if (!KEPT.test(source)) continue
    gone.delete(file)
    if (registered.has(file)) continue
    violations.push(
      `${file}: keeps a text's line breaks as written; draw words through RichText (shared/ui/RichText.vue), or register the file in raw-text.mjs with what it shows that is not prose`,
    )
  }
  for (const file of gone) violations.push(`${file}: registered as showing raw text, and gone`)
  return violations
}
