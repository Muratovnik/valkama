import { inject, provide, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'

/** A project as the app names it: its id and the name a reader sees. */
type ProjectName = { display_name: string; project_id: string }

/**
 * A space as the app lists it: where it is, its key, and the name a reader sees, with the
 * projects the scope choice offers in it, its own and those of other spaces its items name.
 */
export type SpaceName = {
  data_scope_id: string
  name: string
  space_key: string
  other_space_projects?: readonly ProjectName[]
  projects?: readonly ProjectName[]
}

const SPACE_NAMES: InjectionKey<Readonly<Ref<readonly SpaceName[]>>> = Symbol('space-names')

/**
 * The space list the app already loads, provided once at the root so that a
 * deep surface can name a space without a prop passed through every layer.
 */
export function provideSpaceNames(spaces: Readonly<Ref<readonly SpaceName[]>>) {
  provide(SPACE_NAMES, spaces)
}

/** The provided list inside a surface that has no provider: empty, so keys show. */
export function useSpaceNames(): Readonly<Ref<readonly SpaceName[]>> {
  return inject(SPACE_NAMES, () => ref<SpaceName[]>([]), true)
}

const listed = <Space extends Pick<SpaceName, 'data_scope_id' | 'space_key'>>(
  spaces: readonly Space[],
  space: { data_scope_id: string; space_key: string },
) =>
  spaces.find(
    (item) => item.data_scope_id === space.data_scope_id && item.space_key === space.space_key,
  )

/** The space's name from the list, or its key when the list does not hold it. */
export function spaceName(
  spaces: readonly SpaceName[],
  space: { data_scope_id: string; space_key: string },
): string {
  return listed(spaces, space)?.name ?? space.space_key
}

/** A key shared by different stores includes a distinguishing part of its store ID. */
export function spaceKeyLabel(
  spaces: readonly Pick<SpaceName, 'data_scope_id' | 'space_key'>[],
  scope: Pick<SpaceName, 'data_scope_id' | 'space_key'>,
  label = scope.space_key,
): string {
  const { data_scope_id: id, space_key: key } = scope
  const stores = spaces
    .filter((space) => space.space_key === key && space.data_scope_id !== id)
    .map((space) => space.data_scope_id)
  if (stores.length === 0) return label
  for (let length = 6; length < id.length; length += 1) {
    const start = id.slice(0, length)
    if (!stores.some((other) => other.startsWith(start))) return `${label} · ${start}…`
    const end = id.slice(-length)
    if (!stores.some((other) => other.endsWith(end))) return `${label} · …${end}`
  }
  return `${label} · ${id}`
}

/** Same-named spaces in the finder keep their key; repeated keys also need the store. */
export function distinguishedSpaceName(
  spaces: readonly SpaceName[],
  space: Pick<SpaceName, 'data_scope_id' | 'space_key'>,
): string {
  const name = spaceName(spaces, space)
  const key = spaceKeyLabel(spaces, space)
  if (key !== space.space_key) return name === space.space_key ? key : `${key} · ${name}`
  const others = spaces.filter(
    (item) =>
      item.name.toLocaleLowerCase() === name.toLocaleLowerCase() &&
      (item.space_key !== space.space_key || item.data_scope_id !== space.data_scope_id),
  )
  if (!others.length) return name
  return name === space.space_key ? key : `${name} · ${key}`
}

/**
 * A project's name as the scope choice names it in that space, or its id when the space does
 * not offer it, as the bar names a project the space does not list.
 */
export function projectName(
  spaces: readonly (Pick<SpaceName, 'data_scope_id' | 'space_key'> & Partial<SpaceName>)[],
  space: { data_scope_id: string; space_key: string },
  project: string,
): string {
  const found = listed(spaces, space)
  return (
    [...(found?.projects ?? []), ...(found?.other_space_projects ?? [])].find(
      (item) => item.project_id === project,
    )?.display_name ?? project
  )
}
