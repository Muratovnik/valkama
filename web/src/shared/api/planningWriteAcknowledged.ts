import { write } from '@/shared/api/planningApi.ts'

/**
 * A write whose caller needs confirmation but reads its effects separately. These routes
 * acknowledge with a JSON object; a missing or unreadable body leaves the result unknown.
 */
export async function writeAcknowledged(
  path: string,
  body: Record<string, unknown>,
): Promise<void> {
  const acknowledgement = await write(path, body)
  if (
    acknowledgement === null ||
    typeof acknowledgement !== 'object' ||
    Array.isArray(acknowledgement)
  )
    throw new Error('Invalid write confirmation')
}
