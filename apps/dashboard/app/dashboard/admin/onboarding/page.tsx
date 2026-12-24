import { internalFetch } from "@/lib/api";
import { redirect } from "next/navigation";
import OnboardingDashboard from "@/components/OnboardingDashboard";

export default async function OnboardingPage() {
  const [guilds, settings] = await Promise.all([internalFetch("/v1/alliance/guilds"), internalFetch("/v1/membership/settings")]);
  if (settings.status === 401 || settings.status === 403) redirect("/dashboard/admin");
  if (!settings.ok) throw new Error("Failed to load onboarding");
  const first = await guilds.json().catch(() => ({}));
  return <OnboardingDashboard initial={guilds.ok ? first : { guilds: [], log: [] }} problem={guilds.ok ? "" : first.message ?? "The guilds could not be loaded from Discord."} meta={await settings.json()} />;
}
