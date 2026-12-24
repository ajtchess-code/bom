import { redirect } from "next/navigation";
import { internalFetch } from "@/lib/api";
import RulesAdmin from "@/components/RulesAdmin";

export const metadata = { title: "Server Rules" };

export default async function RulesPage() {
  const [rules, summary] = await Promise.all([internalFetch("/v1/community/rules"), internalFetch("/v1/admin/summary")]);
  if (rules.status === 401) redirect("/");
  if (rules.status === 403) redirect("/dashboard");
  if (!rules.ok || !summary.ok) throw new Error("The rules could not be loaded.");
  return <RulesAdmin initial={await rules.json()} channels={(await summary.json()).context?.textChannels ?? []} />;
}
