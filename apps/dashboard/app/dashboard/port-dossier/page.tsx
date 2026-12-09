import { redirect } from "next/navigation";
import PortDossier from "@/components/PortDossier";
export default async function Page({ searchParams }: { searchParams: Promise<{ port?: string }> }) {
  const p = await searchParams;
  if (!p.port) redirect("/dashboard/map");
  return <PortDossier portKey={p.port ?? ""} />;
}
