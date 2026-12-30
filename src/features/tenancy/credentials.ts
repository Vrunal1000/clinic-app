import { z } from "zod";

export const USERNAME_MIN = 10;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 72;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters, with a capital letter, a small letter, a number and a special character such as ! @ # -`;

// The same set Supabase Auth accepts, so the form and the server never disagree.
const SPECIAL = "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";

/** The email address is the username. */
export const username = z
  .email("Enter a valid email address.")
  .min(USERNAME_MIN, `The email address must be at least ${USERNAME_MIN} characters.`)
  .transform((v) => v.toLowerCase());

/** Rules for choosing a password. Signing in does not apply them, so existing accounts keep working. */
export const newPassword = z.string().superRefine((value, ctx) => {
  const missing = [
    value.length < PASSWORD_MIN && `at least ${PASSWORD_MIN} characters`,
    !/[A-Z]/.test(value) && "a capital letter",
    !/[a-z]/.test(value) && "a small letter",
    !/\d/.test(value) && "a number",
    ![...value].some((c) => SPECIAL.includes(c)) && "a special character",
  ].filter(Boolean);
  if (missing.length) ctx.addIssue({ code: "custom", message: `Password needs ${missing.join(", ")}.` });
  if (value.length > PASSWORD_MAX) ctx.addIssue({ code: "custom", message: `Password must be ${PASSWORD_MAX} characters or fewer.` });
});
