import AllianceDashboardShell from "@/components/AllianceDashboardShell";
import { getSession } from "@/lib/session";
import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import DashboardShell from "@/components/DashboardShell";
import { ALLIANCE, seasonFor } from "@bom/shared";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const season = seasonFor(new Date(), process.env.BOM_SEASON);
  const session = await getSession();
  if (!session) redirect("/");
  const accessResponse = await internalFetch("/v1/access");
  if (accessResponse.status === 401 || accessResponse.status === 403) redirect("/?auth=member");
  const access = accessResponse.ok ? await accessResponse.json() : { dashboardAdmin: false };
  // Alliance Self-Service: leaders and officers for their own guild, admins for every guild.
  const leader = Boolean(access.dashboardAdmin || [ALLIANCE.leader, ALLIANCE.officer].some((r) => access.access?.roles?.includes(r)));
  if (access.guestOnly)
    return (
      <div className="pbAlliedShell">
        <header>
          <b>Band of Misfits</b>
          <a href="/dashboard/recruitment">Applications</a>
          {season === "christmas" && <a href="/dashboard/secret-santa">Secret Santa</a>}
          <a href="/api/auth/logout">Sign out</a>
        </header>
        <main>{children}</main>
      </div>
    );
  if (access.allianceOnly) return <AllianceDashboardShell season={season} leader={leader}>{children}</AllianceDashboardShell>;
  if (access.pbOnly)
    return (
      <div className="pbAlliedShell">
        <header>
          <b>Allied Port Battles</b>
          <a href="/dashboard/rankings">Rankings</a>
          <a href="/dashboard/port-battles">Port Battles</a>
          {leader && <a href="/dashboard/alliance">My Guild</a>}
          {season === "christmas" && <a href="/dashboard/secret-santa">Secret Santa</a>}
          <a href="/api/auth/logout">Sign out</a>
        </header>
        <main>{children}</main>
      </div>
    );
  return (
    <DashboardShell session={session} admin={Boolean(access.dashboardAdmin)} leader={leader} season={season}>
      {children}
    </DashboardShell>
  );
}
