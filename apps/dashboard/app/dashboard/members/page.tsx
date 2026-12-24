import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import Roster from "@/components/Roster";

// Addresses in older Discord messages and bookmarks.
const moved: Record<string, string> = { role: "customization", sticker: "stickers", emoji: "emojis", animated_emoji: "emojis", soundboard: "soundboard" };
export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { view, type } = await searchParams;
  const target = moved[view === "media" ? (type ?? "soundboard") : view === "role" ? "role" : ""];
  if (target) redirect("/dashboard/" + target);
  const r = await internalFetch("/v1/membership/roster"), body = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) redirect("/?auth=member");
  return <Roster title="Members" intro="Everyone in the guild, highest role first." groups={body.groups ?? []} problem={r.ok ? undefined : (body.message ?? "The roster could not be loaded. Try again.")} />;
}
