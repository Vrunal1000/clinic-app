export type ActionState = { ok?: boolean; message?: string; redirectTo?: string };

/**
 * Sends the browser to an app path after an action. Do not use redirect() in actions:
 * Next.js resolves it with an internal request that loses the hostname our proxy routes on.
 */
export const goTo = (path: `/${string}`): ActionState => ({ ok: true, redirectTo: path });

export const fail = (message: string): ActionState => ({ ok: false, message });
export const done = (message: string): ActionState => ({ ok: true, message });

/** Turns a database error into a message staff can act on. Unknown errors are logged, not shown. */
export function dbFailure(error: { code?: string; message: string }): ActionState {
  if (error.code === "P0001") return fail(error.message);
  if (error.code === "42501") return fail("You do not have permission to do this.");
  if (error.code === "23505") return fail("This entry already exists.");
  if (error.code === "23514" || error.code === "22P02") return fail("Some details are missing or not valid.");
  console.error("database_error", error.code, error.message);
  return fail("This could not be saved. Try again.");
}
