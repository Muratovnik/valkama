/** The one shape of a text the service composed: its key and that key's own values. */
import { strictObject, z } from '@/shared/api/contract.ts'

/** One key with its values; the outer object is a plain `z.object` so a union can tell keys apart. */
export const message = <K extends string, V extends z.ZodRawShape>(key: K, values: V) =>
  z.object({ key: z.literal(key), values: strictObject(values) }).strict()

/** What a fired watch's action did, or why the card stayed where it stood. */
export const outcomeActSchema = z.discriminatedUnion('key', [
  message('asked', {}),
  message('to_triage', {}),
  message('in_triage', {}),
  message('closed', {}),
  message('held', {}),
  message('overtaken', {}),
  message('no_triage', {}),
  /** The refusal is the service's, as written. */
  message('refused', { refusal: z.string().min(1).max(4000) }),
])
