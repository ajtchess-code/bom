import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import PortBattleAdmin from "@/components/PortBattleAdmin";
import RatingsRoster from "@/components/port-battles/RatingsRoster";
export default async function PortBattleAdminPage() {
  const [configR, catalogueR, accessR] = await Promise.all([
    internalFetch("/v1/wosb/pb-config"),
    internalFetch("/v1/wosb/catalogue"),
    internalFetch("/v1/access"),
  ]);
  if (configR.status === 401) redirect("/");
  if (configR.status === 403) redirect("/dashboard");
  if (!configR.ok || !catalogueR.ok) throw new Error("Failed to load Port Battle configuration");
  const config: any = await configR.json();
  if (!config.manager) redirect("/dashboard/port-battles");
  const access = accessR.ok ? await accessR.json() : {};
  return (
    <div className="adminSection">
      <PortBattleAdmin initial={config} catalogue={await catalogueR.json()} admin={Boolean(access.dashboardAdmin)} />
      {!config.pbOnly && <RatingsRoster />}
    </div>
  );
}
