import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import RankingsAdmin from "@/components/port-battles/RankingsAdmin";

export const metadata = { title: "Rankings Admin · Band of Misfits" };

export default async function RankingsAdminPage() {
  const r = await internalFetch("/v1/wosb/pb-config");
  if (r.status === 401) redirect("/");
  if (r.status === 403) redirect("/dashboard");
  if (!r.ok) throw new Error("Failed to load Rankings administration");
  const cfg: any = await r.json();
  if (!cfg.manager || cfg.pbOnly) redirect("/dashboard/rankings");
  return <RankingsAdmin />;
}
