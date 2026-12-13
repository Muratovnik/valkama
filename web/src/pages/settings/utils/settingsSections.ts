import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

export const SETTINGS_SECTIONS = ['general', 'participation', 'diagnostics'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

export function settingsSection(value: unknown) {
  return SETTINGS_SECTIONS.find((section) => section === value)
}

/** A field opened from Diagnostics belongs to its original address. Only the tab travels. */
export function settingsAcrossScopes(
  state: PlatformRoute['state'],
): NonNullable<PlatformRoute['state']> {
  const section = settingsSection(state?.section)
  return section ? { section } : {}
}
