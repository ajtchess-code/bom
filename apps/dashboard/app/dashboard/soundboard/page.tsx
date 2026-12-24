import { redirect } from "next/navigation";
import { internalFetch } from "@/lib/api";
import { getSession } from "@/lib/session";
import SoundPage from "@/components/customize/SoundPage";

export default async function Page() {
  const [user, r] = await Promise.all([getSession(), internalFetch("/v1/membership/customization")]);
  if (!user || r.status === 401 || r.status === 403) redirect("/?auth=member");
  if (!r.ok) throw new Error("Discord did not answer");
  return <SoundPage context={await r.json()} me={user.id} />;
}
