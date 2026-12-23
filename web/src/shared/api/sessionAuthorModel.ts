import { strictObject, z } from '@/shared/api/contract.ts'
export const sessionAuthorSchema = strictObject({
  title: z.string().min(1).max(200).optional(),
  // The folder the session stands in, sent only where its client gave it no title.
  folder: z.string().min(1).optional(),
  client: z.string().min(1).max(200),
  session_id: z.string().min(1).max(200),
  agent_id: z.string().min(1).max(200).optional(),
})
export type SessionAuthor = z.infer<typeof sessionAuthorSchema>
