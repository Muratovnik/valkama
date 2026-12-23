import { strictObject, z } from '@/shared/api/contract.ts'
export const sessionAuthorSchema = strictObject({
  client: z.string().min(1).max(200),
  session_id: z.string().min(1).max(200),
  agent_id: z.string().min(1).max(200).optional(),
})
export type SessionAuthor = z.infer<typeof sessionAuthorSchema>
