import { CheckCircle2, CircleAlert } from "lucide-react";

export function ConnectionBadge({ connected, label }: { connected: boolean; label: string }) {
  return (
    <span className={connected ? "badge badge-ok" : "badge badge-warn"}>
      {connected ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}
      {label}
    </span>
  );
}
