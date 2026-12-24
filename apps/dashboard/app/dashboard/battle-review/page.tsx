import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import PrepReviewDashboard from "@/components/PrepReviewDashboard";
async function get() {
  const r = await internalFetch("/v1/prep-review/bootstrap");
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error("The Strategy Hub could not be loaded");
  return r.json();
}
export default async function PrepReviewPage() {
  const data = await get();
  return (
    <PrepReviewDashboard
      initialKind="REVIEW"
      initialPorts={data.ports ?? []}
      initialSessions={data.sessions ?? []}
      me={data.me}
      limit={data.limit}
    />
  );
}
