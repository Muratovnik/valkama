import { inject, onScopeDispose, provide, shallowRef, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AttachedCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'
import { commitName, writtenCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import {
  provideDocumentOpener,
  useDocumentLinks,
  useDocumentOpener,
} from '@/entities/project-document/documentLinks.ts'
import type { DocumentTarget } from '@/entities/project-document/documentLinks.ts'

import { fetchSessionContext } from '@/shared/api/api.ts'
import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import { planningSpaceRef, sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { WorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'

interface TranscriptShell {
  context: Readonly<Ref<PlatformContextReady | null>>
  primary: Readonly<Ref<string | null>>
  scope: Readonly<Ref<OperatingScope>>
  source: Readonly<Ref<ResolvedRef | null>>
  go: (route: PlatformRoute) => void
  notice: (message: string) => void
}

const SHELL: InjectionKey<TranscriptShell> = Symbol('transcript-shell')
export const provideTranscriptShell = (shell: TranscriptShell) => provide(SHELL, shell)

export type TranscriptLink =
  | { item: WorkItemRef; kind: 'item' }
  | { document: DocumentTarget; kind: 'document' }
  | { commit: AttachedCommit; item: WorkItem; kind: 'commit'; space: string }

export function linkIdentity(link: TranscriptLink) {
  let parts
  if (link.kind === 'item') parts = [link.item.reference, link.item.space_ref.data_scope_id]
  else if (link.kind === 'commit') parts = [link.commit.repository, link.commit.hash]
  else parts = [link.document.project, link.document.path, link.document.suffix]
  return JSON.stringify([link.kind, ...parts])
}

export function linkLabel(link: TranscriptLink) {
  if (link.kind === 'item') return link.item.reference
  if (link.kind === 'document') return link.document.path
  return commitName(link.commit)
}

/**
 * A transcript can stand over a completely unrelated board. Only a verified session binding
 * can name the base of its paths or the task whose attached commits it may display.
 */
export function useTranscriptLinks(
  target: TranscriptTarget,
  open: (link: TranscriptLink, from: HTMLElement | null) => void,
  active: () => boolean = () => true,
  openings: () => number = () => 0,
) {
  const provided = inject(SHELL)
  if (!provided) throw new Error('The transcript reader needs its shell')
  const shell = provided
  const { t } = useI18n()
  const origin = shallowRef<string>()
  const attached = shallowRef<WorkItem>()
  let present = true
  onScopeDispose(() => {
    present = false
  })

  async function resolve() {
    const known = shell.source.value
    const context =
      known?.session === target.session_id ? known : await fetchSessionContext(target.session_id)
    if (!present || !context.resolved || context.session !== target.session_id) return
    const resource = context.space_root?.resource_ref
    const space = planningSpaceRef(resource ?? undefined)
    if (
      !space ||
      !resource ||
      space.data_scope_id !== shell.primary.value ||
      !shell.context.value?.spaces.some((candidate) => sameSpace(space, candidate))
    )
      return
    origin.value = resource.resource_id
    if (!context.work_item) return
    const item = await fetchWorkItem(context.work_item, space)
    if (present && item.reference === context.work_item) attached.value = item
  }
  // Both readers can stay visible while the user changes sides. An explicit
  // return retries missing bindings without resetting the conversation or
  // issuing a second concurrent request. Coalesce returns during a slow read.
  let reading = false
  let requested = false
  async function bind() {
    if (!active() || attached.value) return
    if (reading) {
      requested = true
      return
    }
    reading = true
    try {
      await resolve()
    } catch {
      // The transcript is still readable without linked files or commits.
    } finally {
      reading = false
      if (present && requested) {
        requested = false
        void bind()
      }
    }
  }
  watch([active, openings], bind, { immediate: true })

  const outer = useDocumentOpener()
  const opener = {
    ...outer,
    get editor() {
      return outer.editor
    },
    openDocument: (document: DocumentTarget) => {
      if (present) open({ kind: 'document', document }, focused())
      return true
    },
  }
  provideDocumentOpener(opener)
  const documents = useDocumentLinks(
    () => (origin.value ? { space: origin.value } : {}),
    undefined,
    opener,
  )
  provideReferenceLinks((reference, parent) => {
    if (reference.kind === 'document') return origin.value ? documents(reference) : null
    if (reference.kind === 'commit') {
      const item = attached.value
      const space = origin.value
      const commit = writtenCommit(item?.commits ?? [], reference.value)
      return item && space && commit
        ? {
            title: t('textLinks.showCommit'),
            open: () => open({ kind: 'commit', commit, item, space }, focused()),
          }
        : null
    }
    const above = parent(reference)
    const resolveItem = above?.openItem
    if (!above || !resolveItem) return above
    return {
      ...above,
      open: () => {
        const from = focused()
        resolveItem(({ reference, space_ref }) => {
          if (present && from?.isConnected)
            open({ kind: 'item', item: { reference, space_ref } }, from)
        })
      },
    }
  })
  return shell
}

function focused() {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null
}
