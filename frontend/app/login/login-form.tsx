"use client";

import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useState } from "react";

export function LoginForm() {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <form action="/login/session" method="post" onSubmit={() => setPending(true)}>
      <label htmlFor="email">Email address</label>
      <input id="email" name="email" type="email" autoComplete="username" required />
      <label htmlFor="password">Password</label>
      <div className="password">
        <input id="password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" required />
        <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
      <button type="submit" className="button" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"} <ArrowRight size={18} />
      </button>
    </form>
  );
}
