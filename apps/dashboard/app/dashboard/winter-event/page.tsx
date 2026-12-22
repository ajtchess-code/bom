import WinterEventDashboard from "@/components/WinterEventDashboard";
import { internalFetch } from "@/lib/api";

export const metadata = {
  title: "Winter Event",
};

export default async function WinterEventPage() {
  const res = await internalFetch("/v1/winter-event/overview");
  const initial = res.ok ? await res.json() : null;

  return <WinterEventDashboard initial={initial} />;
}
