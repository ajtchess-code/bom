import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import MembershipDashboard from "@/components/MembershipDashboard";

export default async function MembershipAdminPage() {
  const [settingsRes, rosterRes, requestsRes] = await Promise.all([
    internalFetch("/v1/membership/settings"),
    internalFetch("/v1/membership/roster"),
    internalFetch("/v1/membership/custom-roles"),
  ]);
  if (settingsRes.status === 401 || settingsRes.status === 403) redirect("/dashboard/admin");
  if (!settingsRes.ok) throw new Error("Failed to load membership administration");
  return (
    <MembershipDashboard
      adminData={await settingsRes.json()}
      initialRoster={rosterRes.ok ? await rosterRes.json() : {}}
      initialRequests={requestsRes.ok ? await requestsRes.json() : []}
    />
  );
}
