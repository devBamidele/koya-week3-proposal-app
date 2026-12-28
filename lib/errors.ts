// One error shape for everything that can go wrong, so every failure reaches the person with
// what failed, why, and what to do. `step` matches the event log's step names.
export class AppError extends Error {
  constructor(
    public status: number,
    public step: string,
    message: string, // plain English: what happened
    public action: string, // plain English: what to do next
    public detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const conflict = (step: string) =>
  new AppError(409, step, 'Someone else changed this proposal while you were working on it.', 'Reload the proposal to see the latest version, then try again.');
