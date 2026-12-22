/**
 * Every point an agent's own decision can be marked with on the event that recorded it, as
 * the store's CHECK constraint holds them. A strict reader refuses a `point` it does not
 * list, so the list grows with the store's in the same release.
 */
export const DECISION_POINTS = [
  'finding',
  'proposed_goal',
  'task_in_goal',
  'decision',
  'cancel_outside',
  'cancel_shared',
  'condition',
  'goal_close',
  'goal_defer',
  'assignment',
] as const

/**
 * The points of work the owner gave: taken up by assignment, or as a task of a goal the owner
 * accepted. Every other point is a choice the agent made itself.
 */
export const COMMISSIONED_POINTS = ['task_in_goal', 'assignment'] as const

/**
 * The points whose line names only the card, so the server sends why beside it: `reason`, null
 * where none was recorded.
 */
export const REASONED_POINTS = ['cancel_outside', 'cancel_shared', 'goal_close'] as const

/** One of those points, whose words are `decisionPoints.<point>` wherever it is said. */
export type DecisionPoint = (typeof DECISION_POINTS)[number]
