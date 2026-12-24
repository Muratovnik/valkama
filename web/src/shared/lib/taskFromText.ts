/**
 * A task made from a passage somebody selected: the bar under the selection asks for the
 * new-task dialog, and the shell, which knows the spaces, opens it filled in. The two meet here,
 * since the bar stands in a card, a document's drawer and a document's own window alike.
 */
import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'

/** Whose text the passage is, which says where the task goes and what it was found in. */
export type PassageOrigin =
  | {
      kind: 'document'
      path: string
      /** The `kb:` anchors over the passage, the nearest first. */
      plan: readonly string[]
      project: string
    }
  | {
      kind: 'item'
      projects: readonly { display_name: string | null; project_id: string }[]
      reference: string
      space: PlanningSpaceRef
      /** Reads the item again, once a task found in it is made. */
      created: () => unknown
    }

export interface TaskPassage {
  /** A Markdown link to the passage, as a text of its own project writes it. */
  link: string
  origin: PassageOrigin
  text: string
}

interface TaskFromText {
  /** Whether a task can be made at all: the main store is known and writable. */
  offered: () => boolean
  /** Settles once the dialog stands, or once it is said why it does not. */
  open: (passage: TaskPassage) => Promise<void>
}

const TASK_FROM_TEXT: InjectionKey<TaskFromText> = Symbol('task-from-text')

export function provideTaskFromText(maker: TaskFromText): void {
  provide(TASK_FROM_TEXT, maker)
}

/** The way to the dialog, or null where no shell provides one. */
export function useTaskFromText(): TaskFromText | null {
  return inject(TASK_FROM_TEXT, null)
}
