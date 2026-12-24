"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import ChristmasDecor from "./ChristmasDecor";
import "./CommunityOperations.css";
export default function AllianceDashboardShell({ children, season = null, leader = false }: { children: React.ReactNode; season?: "christmas" | null; leader?: boolean }) {
  const path = usePathname();
  return (
    <div className="allianceShell">
      {season === "christmas" && <ChristmasDecor />}
      <header>
        <Link href="/dashboard/port-battles">
          <b>Band of Misfits · Alliance Dashboard</b>
        </Link>
        <nav aria-label="Alliance navigation">
          {[
            ["/dashboard/port-battles", "Port Battles"],
            ["/dashboard/diplomacy", "Guilds & Alliances"],
            ...(leader ? [["/dashboard/alliance", "My Guild"]] : []),
            ["/dashboard/rankings", "Rankings"],
            ["/dashboard/courier", "Courier"],
            ["/dashboard/music", "Music"],
            ...(season === "christmas" ? [["/dashboard/secret-santa", "Secret Santa"]] : []),
          ].map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
              {label}
            </Link>
          ))}
          <a href="/api/auth/logout">Sign out</a>
        </nav>
      </header>
      <main>{children}</main>
    </div>
  );
}
