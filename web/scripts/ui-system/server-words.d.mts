import type { UiSource } from './sources.mjs'

export declare const SERVER_WORDS: ReadonlyMap<string, string>

export declare function scanServerWords(
  sources: readonly UiSource[],
  registered?: ReadonlyMap<string, string>,
): string[]
