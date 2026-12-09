import { redirect } from "next/navigation";
import AllianceScheduling from "@/components/port-battles/AllianceScheduling";
import { internalFetch } from "@/lib/api";
import { getSession } from "@/lib/session";

export const metadata = { title: "Alliance Battles" };

async function get(path: string) {
  const r = await internalFetch(path);
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error(`Alliance scheduling request failed: ${path}`);
  return r.json();
}

export default async function AllianceBattlesPage() {
  const [battles, access, pbAccess, config, session] = await Promise.all([
    get("/v1/wosb/port-battles"),
    get("/v1/access"),
    get("/v1/wosb/pb-access"),
    get("/v1/wosb/pb-config"),
    getSession(),
  ]);
  return (
    <AllianceScheduling
      initialBattles={battles ?? []}
      config={config}
      admin={Boolean(access.dashboardAdmin)}
      officer={Boolean(pbAccess.manager && !pbAccess.pbOnly)}
      schedulerTags={pbAccess.schedulerTags ?? []}
      viewerId={String(session?.id ?? "")}
    />
  );
}
