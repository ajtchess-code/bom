import { redirect } from "next/navigation";
import PortTimers from "@/components/port-battles/PortTimers";
import { internalFetch } from "@/lib/api";

export const metadata = { title: "Port Timers" };

async function get(path: string) {
  const r = await internalFetch(path);
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error(`Port timers request failed: ${path}`);
  return r.json();
}

export default async function PortTimersPage() {
  const [timers, access, pbAccess, config] = await Promise.all([
    get("/v1/wosb/port-timers"),
    get("/v1/access"),
    get("/v1/wosb/pb-access"),
    get("/v1/wosb/pb-config"),
  ]);
  const officer = Boolean(access.dashboardAdmin || (pbAccess.manager && !pbAccess.pbOnly && !config.pbOnly));
  const guilds = (config.guilds ?? []).map((g: any) => String(g.tag ?? "").toUpperCase()).filter(Boolean);
  return (
    <PortTimers
      initial={timers}
      officer={officer}
      guilds={[...new Set<string>(["BOM", ...guilds])].sort()}
      alliance={["BOM", ...(config.guilds ?? []).filter((g: any) => g.allied === true).map((g: any) => String(g.tag ?? "").toUpperCase()).filter(Boolean)]}
      gameTimeOffsetMinutes={Number(config.gameTimeOffsetMinutes ?? 60)}
    />
  );
}
