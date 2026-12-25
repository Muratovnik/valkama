/**
 * What a menu holds (`VMenu`): actions, on/off settings and one-of-a-few choices, in the
 * order the host lists them. Each entry says what a choice of it does; the menu closes
 * after any of them, as a menu does.
 *
 * - `action` does something once: `menuitem`. One that `opens` what takes focus next, such
 *   as a dialog, runs once the menu has gone, with focus already back on the menu's button.
 * - `toggle` turns one thing on or off and shows which: `menuitemcheckbox`, a check when on.
 * - `choice` picks one value of a few under its own caption: a group of `menuitemradio`,
 *   set apart from what stands before it by a rule.
 * - `note` is a line of words with nothing to choose: what the menu has to say before its
 *   entries, which the open menu gives as its description.
 * - `submenu` opens a list of actions beside it: → or a press opens it, ← or Escape closes it.
 *
 * An entry that stands `apart` starts a group, set off from what is before it by a rule.
 */
export type MenuEntry =
  | MenuAction
  | {
      entries: readonly MenuAction[]
      key: string
      kind: 'submenu'
      label: string
      apart?: boolean
      icon?: string
    }
  | {
      checked: boolean
      key: string
      kind: 'toggle'
      label: string
      disabled?: boolean
      icon?: string
      select: (checked: boolean) => void
    }
  | {
      key: string
      kind: 'note'
      label: string
      /** A second line, quieter and no longer than two lines. */
      detail?: string
    }
  | {
      key: string
      kind: 'choice'
      /** Names what the values choose: a caption over them, unless they are all the menu holds. */
      label: string
      options: readonly { label: string; value: string; icon?: string }[]
      value: string
      select: (value: string) => void
    }

export interface MenuAction {
  key: string
  kind: 'action'
  label: string
  apart?: boolean
  /** Why the entry is here, on a quieter second line. */
  detail?: string
  disabled?: boolean
  icon?: string
  /** Text a person wrote, as a task's title: one line, its whole words in a hint. */
  oneLine?: boolean
  /**
   * Choosing it opens something that takes focus, a dialog: what it opens gives focus
   * back to the menu's button when it closes, and the menu does not take it from there.
   */
  opens?: boolean
  select: () => void
}

/**
 * Where a menu with no button of its own stands (`VMenu`'s `at`): the box it lines up with, a
 * pointer's being a point, and what takes the focus back.
 */
export interface MenuPlace {
  getBoundingClientRect: () => DOMRect
  returnTo: () => HTMLElement | null
}
