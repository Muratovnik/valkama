import { attachedSpaceRef, spaceRef, workItem } from './planningFixtures.ts'

type Row = { reference: string; title: string; writable: boolean }

/** One finder row; `n` keeps each row's identity distinct. */
export function finderRow({ reference, title, writable }: Row, n: number) {
  return {
    target: {
      space_ref: writable ? spaceRef : attachedSpaceRef,
      reference,
      writable,
    },
    item: {
      work_item_id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      planning_space_id: workItem.planning_space_id,
      reference,
      title,
      state: { name: n % 2 ? 'Dev' : 'Backlog' },
      open: true,
      container_state: null,
      claim_ref: '',
    },
  }
}
