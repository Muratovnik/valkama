import { strictObject, z } from '@/shared/api/contract.ts'
export const sessionAuthorSchema = strictObject({
  title: z.string().min(1).max(200).optional(),
  client: z.string().min(1).max(200),
  session_id: z.string().min(1).max(200),
  agent_id: z.string().min(1).max(200).optional(),
})
