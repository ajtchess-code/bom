import { redirect } from "next/navigation";
import { internalFetch } from "@/lib/api";
import { getSession } from "@/lib/session";
import StickerPage from "@/components/customize/StickerPage";

export default async function Page() {
  const [user, r] = await Promise.all([getSession(), internalFetch("/v1/membership/customization")]);
  if (!user || r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error("Discord did not answer");
  return <StickerPage context={await r.json()} me={user.id} />;
}
