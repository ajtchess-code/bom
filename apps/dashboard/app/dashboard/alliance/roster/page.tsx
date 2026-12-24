import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import Roster from "@/components/Roster";

export default async function AllianceRosterPage() {
  const r = await internalFetch("/v1/alliance/roster"), body = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  return <Roster title="Alliance Roster" intro="Every guild in the alliance and its members in this server." groups={body.groups ?? []} problem={r.ok ? undefined : (body.message ?? "The roster could not be loaded. Try again.")} />;
}
