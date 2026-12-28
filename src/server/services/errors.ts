/** A request that is well-formed but cannot be satisfied; the message is safe to show users. */
export class PlanningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanningError';
  }
}
