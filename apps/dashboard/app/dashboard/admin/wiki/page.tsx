import { redirect } from "next/navigation";
import { internalFetch } from "@/lib/api";
import WikiManage from "@/components/wiki/WikiManage";
import "../../wiki/game-wiki.css";

export const metadata = { title: "Wiki & Knowledge" };

export default async function WikiAdminPage() {
  const access = await internalFetch("/v1/access");
  if (access.status === 401) redirect("/");
  if (!access.ok || !(await access.json()).dashboardAdmin) redirect("/dashboard");
  return <WikiManage />;
}
