import { redirect } from "next/navigation";
import { findPage } from "@/lib/wikiPages";

// The ship pages live in the wiki. Search results and Discord links still use /dashboard/ships?ship=ship:bellona.
export default async function ShipsPage({ searchParams }: { searchParams: Promise<{ ship?: string }> }) {
  const ship = String((await searchParams).ship ?? "");
  const name = (ship.split(":").slice(1).join(" ") || ship).replaceAll("-", " ");
  const page = (name && (await findPage(name, "Ships"))) || "category/ships.html";
  redirect(`/dashboard/wiki?page=${encodeURIComponent(page)}`);
}
