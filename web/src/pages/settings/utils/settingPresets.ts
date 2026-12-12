/** The values of a group of settings, by the setting each belongs to. */
type SettingValues = Readonly<Record<string, string | number | boolean>>

type PresetComparison<Preset> = {
  count: number
  expected: Readonly<Partial<Record<string, string>>>
  nearest: Preset
}

/**
 * The closest preset and the expected value of every row that differs from it.
 *
 * A preset says a value for each of its settings; the group is that preset when every one
 * of them agrees. No preset is "custom": a set that matches none is said, not chosen.
 */
export function presetOf<Preset extends string>(
  values: SettingValues,
  presets: Readonly<Record<Preset, Readonly<Record<string, string>>>>,
): PresetComparison<Preset> | null {
  let nearest: PresetComparison<Preset> | null = null
  for (const preset of Object.keys(presets) as Preset[]) {
    const wanted = presets[preset]
    const differences = Object.entries(wanted).filter(([key, value]) => values[key] !== value)
    if (nearest === null || differences.length < nearest.count) {
      nearest = {
        count: differences.length,
        expected: Object.fromEntries(differences),
        nearest: preset,
      }
    }
    if (differences.length === 0) break
  }
  return nearest
}
