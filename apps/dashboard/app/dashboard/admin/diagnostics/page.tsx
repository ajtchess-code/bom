import AlertsAdmin from "@/components/AlertsAdmin";
import ConfigDiagnostics from "@/components/ConfigDiagnostics";
import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import AdminDashboard from "@/components/AdminDashboard";
export default async function Page() {
  const [r, operations] = await Promise.all([internalFetch("/v1/admin/summary"), internalFetch("/v1/admin/operations")]);
  if (r.status === 401) redirect("/");
  if (r.status === 403) redirect("/dashboard");
  if (!r.ok) throw new Error("Unable to load configuration");
  const summary = await r.json();
  return (
    <div className="adminSection">
      <AdminDashboard section="diagnostics" initial={summary} />
      {operations.ok && <AlertsAdmin initial={await operations.json()} channels={summary.context?.textChannels ?? []} />}
      <ConfigDiagnostics />
    </div>
  );
}
