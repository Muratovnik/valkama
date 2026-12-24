import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import type { TextRun } from '@/shared/ui/textRuns.ts'

export type ControlIconName =
  | 'language'
  | 'vscode'
  | 'editor'
  | 'terminal'
  | 'command'
  | 'cursor'
  | 'codex'
  | 'claude'
  | 'client'
  | 'filters'
  | 'last-place'
  | 'off'
  | 'memory'
  | 'board'
  | 'skills'
  | 'search'
  | 'check'
  | 'chevron'

export interface ChoiceOption {
  label: string
  value: string
  description?: string
  disabled?: boolean
  /** The heading the option stands under; neighbours that name the same one share it. */
  group?: string
  icon?: ControlIconName
  /**
   * The label as the runs a list draws it in, where it holds a work item's title
   * (`titleRuns`); `writtenText` of them is `label`. Without them the label is drawn as text.
   */
  runs?: readonly TextRun[]
  /** A hover hint on the option and on the chosen value; it is not drawn. */
  title?: string
}

export interface ChoiceValueCodec {
  readonly tokenToValue: ReadonlyMap<string, string>
  readonly valueToToken: ReadonlyMap<string, string>
}

/** Reka reserves '' for unset, while product filters legitimately use it. */
export function choiceValueCodec(
  options: readonly Pick<ChoiceOption, 'value'>[],
): ChoiceValueCodec {
  const valueToToken = new Map<string, string>()
  const tokenToValue = new Map<string, string>()
  for (const option of options) {
    if (valueToToken.has(option.value)) continue
    const token = `choice:${encodeURIComponent(option.value)}`
    valueToToken.set(option.value, token)
    tokenToValue.set(token, option.value)
  }
  return { valueToToken, tokenToValue }
}

export function encodeChoiceValue(codec: ChoiceValueCodec, value: string): string | null {
  return codec.valueToToken.get(value) ?? null
}

export function decodeChoiceValue(codec: ChoiceValueCodec, token: string): string | null {
  return codec.tokenToValue.get(token) ?? null
}

/** The options whose words or note hold what was typed, folded; all of them for nothing. */
export function choicesMatching<T extends ChoiceOption>(options: readonly T[], query: string): T[] {
  const needle = termOf(query)
  return needle
    ? options.filter((option) => holdsTerm(`${option.label} ${option.description ?? ''}`, needle))
    : [...options]
}

/** The options in their order, cut where the heading they stand under changes. */
export function choiceRuns<T extends ChoiceOption>(options: readonly T[]) {
  const runs: { group: string | undefined; options: T[] }[] = []
  for (const option of options) {
    const last = runs.at(-1)
    if (last && last.group === option.group) last.options.push(option)
    else runs.push({ group: option.group, options: [option] })
  }
  return runs
}

/**
 * Reka gives a list's focus back to its trigger as the list goes, on a timer of its own. A
 * choice whose effect has taken focus elsewhere by then, a field it opened to be typed in, keeps
 * it there: the trigger took it back from under the caret. Its `close-auto-focus` handler.
 */
export function keepMovedFocus(event: Event) {
  const now = document.activeElement
  const moved = !focusOnNothing() && !now?.closest('.choice-select, .choice-popup')
  if (moved) event.preventDefault()
}

/** One row of a grouped list (`OptionGroups`). */
export interface OptionRow {
  key: string
  text: string
  detail?: string
  /** The glyph in the check's place, for a row that does something rather than choose. */
  icon?: string
  /** What a screen reader says of the row where its word alone says too little; it starts with the word. */
  name?: string
  /** The row leads to a list of its own, and says so with a chevron at its end. */
  next?: boolean
  /** Absent for a row that is no value, which a press does not choose but follows. */
  selected?: boolean
}

/** A named group of rows in a grouped list (`OptionGroups`). */
export interface OptionGroup<Row> {
  id: string
  name: string
  options: readonly Row[]
  /** The group's name is a row too, the way back to the list this one was opened from. */
  back?: { key: string; name: string }
  /** No head: the group's rows say what they are, and its name labels it for a screen reader. */
  bare?: boolean
  choices?: readonly {
    key: string
    name: string
    selected: boolean
    text: string
    title: string
  }[]
  /** Said under the rows, and no row: a read that failed, nothing found. */
  note?: string
  /** The rows are being read: their outline stands under those that are there. */
  waits?: boolean
}

/** The id of an option in a grouped list (`OptionGroups`), by its place in reading order. */
export const optionGroupItemId = (listId: string, place: number) => `${listId}-${place}`
