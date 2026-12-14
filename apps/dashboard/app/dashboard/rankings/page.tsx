import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import RankingsDashboard from "@/components/RankingsDashboard";

export default async function RankingsPage() {
  const r = await internalFetch("/v1/wosb/pb-config");
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error("Rankings Access Unavailable");
  const cfg = await r.json();
  return <RankingsDashboard officer={Boolean(cfg.manager && !cfg.pbOnly)} />;
}
