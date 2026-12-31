"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/lib/action";
import { cn } from "@/lib/utils";

type Props = {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  children?: React.ReactNode;
  className?: string;
  variant?: "default" | "outline" | "destructive";
  confirm?: string;
  resetOnSuccess?: boolean;
};

export function ActionForm({ action, submit, children, className, variant = "default", confirm, resetOnSuccess }: Props) {
  const [state, dispatch, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.redirectTo) window.location.assign(state.redirectTo);
  }, [state]);

  useEffect(() => {
    if (resetOnSuccess && state.ok) ref.current?.reset();
  }, [resetOnSuccess, state]);

  return (
    <form
      ref={ref}
      action={dispatch}
      className={cn("space-y-4", className)}
      onSubmit={(event) => {
        // Submitting by hand stops React clearing the fields when the server rejects them.
        event.preventDefault();
        if (pending || (confirm && !window.confirm(confirm))) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant={variant} disabled={pending}>{pending ? "Saving..." : submit}</Button>
        {state.message && !pending && (
          <p role={state.ok ? "status" : "alert"} className={cn("text-sm font-medium", state.ok ? "text-emerald-800" : "text-red-700")}>{state.message}</p>
        )}
      </div>
    </form>
  );
}
