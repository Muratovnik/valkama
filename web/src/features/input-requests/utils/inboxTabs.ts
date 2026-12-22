import { kindOf } from '@/features/input-requests/utils/questionKinds.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/** The tabs: what to answer, what to accept, what to sort out and what is new. */
export type InboxTab = WaitingTab | 'findings' | 'news'

/** The two tabs whose content waits for the owner, and which the number on the rail counts. */
export type WaitingTab = 'answer' | 'accept'

/** A result in review is accepted or returned; every other question is answered. */
export const waitingTab = (entry: InputRequestEntry): WaitingTab =>
  kindOf(entry) === 'review' ? 'accept' : 'answer'
