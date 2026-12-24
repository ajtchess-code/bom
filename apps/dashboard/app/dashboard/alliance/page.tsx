import { internalFetch } from "@/lib/api";
import AllianceSelfService from "@/components/AllianceSelfService";

export default async function AlliancePage() {
  const r = await internalFetch("/v1/alliance/self"), body = await r.json().catch(() => ({}));
  return <AllianceSelfService initial={r.ok ? body : null} problem={r.ok ? "" : body.message ?? "This page could not be loaded. Try again."} />;
}
