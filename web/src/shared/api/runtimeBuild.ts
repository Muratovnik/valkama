import { secureFetch } from '@/shared/api/secureFetch.ts'

/** Content digest of the UI alone. Moving the store or restarting the backend does not change it. */
export function buildDigest(value: unknown): string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : ''
}

export async function serverUiBuild(signal: AbortSignal): Promise<string> {
  const response = await secureFetch('/api/runtime', { cache: 'no-store', signal })
  if (!response.ok) return ''
  const data = await response.json()
  return data?.interface_version === 'runtime' ? buildDigest(data.static?.sha256) : ''
}
