import { kindOf } from '@/features/input-requests/utils/questionKinds.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/**
 * The tabs: what to answer, what to accept, what to start, which stands only while something waits
 * for the owner's word, what to sort out, what is new and what the owner has decided.
 */
export type InboxTab = WaitingTab | 'start' | 'findings' | 'news' | 'decided'

/** The two tabs whose content waits for the owner, and which the number on the rail counts. */
export type WaitingTab = 'answer' | 'accept'

/** How many a tab holds, and whether that is all of it; null while nothing has been read. */
export interface TabCount {
  incomplete: boolean
  value: number | null
}

/** A result in review is accepted or returned; every other question is answered. */
export const waitingTab = (entry: InputRequestEntry): WaitingTab =>
  kindOf(entry) === 'review' ? 'accept' : 'answer'
