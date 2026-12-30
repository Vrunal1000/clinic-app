import { notFound } from "next/navigation";

// The proxy rewrites "/" to a surface based on the hostname, so this is never served directly.
export default function UnroutedPage() {
  notFound();
}
