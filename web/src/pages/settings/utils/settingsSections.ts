import { DOCTOR_FIELDS, isDoctorField } from '@/pages/settings/utils/doctorField.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

export const SETTINGS_SECTIONS = [
  'general',
  'alerts',
  'accounts',
  'prices',
  'participation',
  'diagnostics',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/**
 * The section an address opens, or undefined where it names none this build has. A field opens
 * the section it stands in now: an address kept from when General held the quota switch names
 * General and the field, and still leads to the switch.
 */
export function settingsSection(value: unknown, field?: unknown): SettingsSection | undefined {
  return isDoctorField(field)
    ? DOCTOR_FIELDS[field].section
    : SETTINGS_SECTIONS.find((section) => section === value)
}

/** A field opened from Diagnostics belongs to its original address. Only the tab travels. */
export function settingsAcrossScopes(
  state: PlatformRoute['state'],
): NonNullable<PlatformRoute['state']> {
  const section = settingsSection(state?.section, state?.query)
  return section ? { section } : {}
}
