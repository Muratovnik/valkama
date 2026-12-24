import type { UiSource } from './sources.mjs'

export declare const RAW_TEXTS: ReadonlyMap<string, string>

export declare function scanRawTexts(
  sources: readonly UiSource[],
  registered?: ReadonlyMap<string, string>,
): string[]
