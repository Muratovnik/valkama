import type { WorkItem } from '@/shared/api/planningModel.ts'

export function isSymmetricLink(kind: WorkItem['links'][number]['kind']): boolean {
  return kind === 'relates-to'
}
