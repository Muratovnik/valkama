import type { UiSource } from './sources.mjs'

export declare const WAITING_WORDS: ReadonlyMap<string, string>

export declare function scanWaitingWords(
  sources: readonly UiSource[],
  registered?: ReadonlyMap<string, string>,
): string[]
