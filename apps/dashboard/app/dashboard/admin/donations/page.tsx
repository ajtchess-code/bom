import { redirect } from "next/navigation";
import { internalFetch } from "@/lib/api";
import DonationsAdmin from "@/components/DonationsAdmin";

export const metadata = { title: "Donations" };

export default async function DonationsPage() {
  const r = await internalFetch("/v1/donations");
  if (r.status === 401) redirect("/");
  if (r.status === 403) redirect("/dashboard");
  if (!r.ok) throw new Error("The donations could not be loaded.");
  return <DonationsAdmin initial={await r.json()} />;
}
