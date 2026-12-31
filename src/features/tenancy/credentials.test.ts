import { describe, expect, it } from "vitest";
import { newPassword, username } from "./credentials";

describe("username", () => {
  it("needs at least 10 characters", () => {
    expect(username.safeParse("ab@cd.com").success).toBe(false);
    expect(username.parse("AB@cde.com")).toBe("ab@cde.com");
  });
});

describe("new password", () => {
  it("accepts the minimum", () => expect(newPassword.safeParse("Aa1!xy").success).toBe(true));
  it.each([
    ["Aa1!x", "too short"],
    ["aa1!xy", "no capital"],
    ["AA1!XY", "no small letter"],
    ["Aab!xy", "no number"],
    ["Aa1bxy", "no special character"],
    ["Aa1 xy", "space is not a special character"],
    [`Aa1!${"x".repeat(69)}`, "too long"],
  ])("rejects %s (%s)", (value) => expect(newPassword.safeParse(value).success).toBe(false));
});
