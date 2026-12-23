import type { UiSource } from './sources.mjs'

export declare const SESSION_IDS: ReadonlyMap<string, string>

export declare function scanSessionIds(
  sources: readonly UiSource[],
  registered?: ReadonlyMap<string, string>,
): string[]
