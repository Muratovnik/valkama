/** A saved filter can name a surface alone. Only a client-qualified key identifies a product. */
const SURFACES = new Set(['app', 'terminal', 'ide', 'ide-terminal', 'headless', 'background'])

type Translate = (key: string) => string

/** Split before decoding: either part can contain punctuation. Keep malformed pasted text legible. */
function decoded(part: string) {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

function surfaceName(surface: string, t: Translate) {
  if (!surface) return t('analytics.values.unknownEnvironment')
  const suffix = surface.indexOf('@wsl:')
  const place = suffix < 0 ? surface : surface.slice(0, suffix)
  const name = SURFACES.has(place) ? t(`open.place.${place}`) : place
  return suffix < 0 ? name : `${name} · WSL ${surface.slice(suffix + 5)}`.trimEnd()
}

function clientName(client: string, t: Translate) {
  if (!client) return t('analytics.values.unknownClient')
  if (client === 'codex' || client === 'claude') return t(`open.settings.family.${client}`)
  return client === 'antigravity' ? 'Antigravity' : client
}

/** One name for the chart, daily series, detail panel, exported rows and filter chips. */
export function environmentLabel(id: string, t: Translate) {
  const pair = /^client:([^:]*):(.*)$/u.exec(id)
  return pair
    ? `${clientName(decoded(pair[1] ?? ''), t)} · ${surfaceName(decoded(pair[2] ?? ''), t)}`
    : surfaceName(id, t)
}
