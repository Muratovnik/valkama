import { inject, onBeforeUnmount, provide, ref, watch } from 'vue'
import type { InjectionKey } from 'vue'
import { useI18n } from 'vue-i18n'

import { ImageRefusal } from '@/shared/api/imageApi.ts'
import {
  IMAGE_LIMIT,
  imageKind,
  imageMarkdown,
  SIGNATURE_BYTES,
} from '@/shared/lib/pastedImages.ts'
import { trackEditorUploads } from '@/shared/ui/editorUploads.ts'

/**
 * Keeps one picture for the text being written and answers the address the text names it by.
 * What it refuses is the server's: an `ImageRefusal` for a picture too large or no picture
 * is said in the words the editor uses for those, and anything else as a failure to attach.
 */
export type ImageAttach = (file: File, signal: AbortSignal) => Promise<{ path: string }>

const ATTACH: InjectionKey<{ keep: ImageAttach; identity?: () => string }> = Symbol('editor-images')

/**
 * Let every editor below this component take a pasted or dropped picture, kept by `attach`.
 * Where a picture belongs is the host's to know — an item's card says which item — so an
 * editor with no host that provides this pastes as a text box always has.
 */
export function provideEditorImages(keep: ImageAttach, identity?: () => string): void {
  provide(ATTACH, { keep, identity })
}

/** Whether the clipboard also carries words, which a paste then writes as it always did. */
function carriesText(transfer: DataTransfer): boolean {
  return transfer.types.includes('text/plain') && transfer.getData('text/plain').trim() !== ''
}

/**
 * A picture pasted or dropped into an editor: refused at once when it is no picture or is
 * larger than the server keeps, otherwise sent, and its Markdown written at the caret once
 * the server has it. Each paste reserves its original position and joins the queue.
 * A second paste never cancels the first. Changing cards cancels every pending file.
 *
 * A clipboard that carries words as well as a picture — a spreadsheet copies its cells as
 * both — is pasted as words: the picture of a table is not what someone pasting it meant.
 * A file is a picture by its first bytes, never by its name or the type it declares.
 */
export function useEditorImages(options: {
  disabled: () => boolean
  reserve: () => { insert: (text: string) => boolean; release: () => void }
}) {
  const attach = inject(ATTACH, null)
  const { t } = useI18n()
  /** Why the last picture was not attached; empty once there is nothing to say. */
  const refusal = ref('')
  /** What is under way, for a reader who cannot see the text change. */
  const status = ref('')
  const pending = ref(false)
  trackEditorUploads(pending)
  type Job = {
    controller: AbortController
    files: readonly File[]
    position: ReturnType<typeof options.reserve>
  }
  const jobs = new Set<Job>()
  let queue: Job[] = []
  let running: Job | null = null

  async function refused(file: File): Promise<string> {
    if (file.size > IMAGE_LIMIT) return t('pastedImages.tooLarge')
    const head = new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer())
    return imageKind(head) ? '' : t('pastedImages.notImage')
  }

  /** The server's refusal in the editor's words, where it said which one it was. */
  function said(error: unknown): string {
    if (error instanceof ImageRefusal && error.status === 413) return t('pastedImages.tooLarge')
    if (error instanceof ImageRefusal && error.status === 415) return t('pastedImages.notImage')
    return t('pastedImages.failed')
  }

  async function attachFiles(job: Job, keep: ImageAttach) {
    const { files, controller, position } = job
    for (const file of files) {
      const reason = await refused(file)
      if (controller.signal.aborted) return
      if (reason) {
        refusal.value = reason
        return
      }
    }
    for (const file of files) {
      const kept = await keep(file, controller.signal)
      if (controller.signal.aborted) return
      if (!position.insert(imageMarkdown(file.name || t('pastedImages.unnamed'), kept.path))) {
        refusal.value = t('pastedImages.noRoom')
        return
      }
    }
  }

  async function send() {
    if (running || !attach) return
    const job = queue.shift()
    if (!job) return
    running = job
    const { controller, position } = job
    try {
      await attachFiles(job, attach.keep)
    } catch (error) {
      if (controller.signal.aborted) return
      refusal.value = said(error)
    } finally {
      position.release()
      jobs.delete(job)
      pending.value = jobs.size > 0
      if (running === job) {
        running = null
        const finished = refusal.value ? '' : t('pastedImages.attached')
        status.value = pending.value ? t('pastedImages.sending') : finished
        void send()
      }
    }
  }

  /** Take the files a paste or a drop carries, leaving every other one to the text box. */
  function take(event: ClipboardEvent | DragEvent, transfer: DataTransfer | null) {
    if (!attach || !transfer || transfer.files.length === 0) return
    if (event.type === 'paste' && carriesText(transfer)) return
    event.preventDefault()
    if (options.disabled()) return
    refusal.value = ''
    const job: Job = {
      files: [...transfer.files],
      controller: new AbortController(),
      position: options.reserve(),
    }
    jobs.add(job)
    queue.push(job)
    pending.value = true
    status.value = t('pastedImages.sending')
    void send()
  }

  function cancel() {
    for (const job of jobs) {
      job.controller.abort()
      job.position.release()
    }
    jobs.clear()
    queue = []
    running = null
    pending.value = false
    refusal.value = ''
    status.value = ''
  }
  if (attach?.identity) watch(attach.identity, cancel, { flush: 'sync' })
  onBeforeUnmount(cancel)

  return {
    pending,
    refusal,
    status,
    /** A new word written clears what was said about the last picture. */
    clear() {
      refusal.value = ''
    },
    paste: (event: ClipboardEvent) => take(event, event.clipboardData),
    drop: (event: DragEvent) => take(event, event.dataTransfer),
    /** A drop lands only where a drag over it was allowed. */
    dragover(event: DragEvent) {
      if (attach && event.dataTransfer?.types.includes('Files')) event.preventDefault()
    },
  }
}
