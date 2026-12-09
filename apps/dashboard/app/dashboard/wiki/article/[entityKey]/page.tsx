import { redirect } from "next/navigation";
import { findPage } from "@/lib/wikiPages";

// Links from the old in-dashboard wiki, such as "ship:bellona".
export default async function WikiArticlePage({ params }: { params: Promise<{ entityKey: string }> }) {
  const key = decodeURIComponent((await params).entityKey);
  const name = (key.split(":").slice(1).join(" ") || key).replaceAll("-", " ");
  const page = await findPage(name);
  redirect(page ? `/dashboard/wiki?page=${encodeURIComponent(page)}` : "/dashboard/wiki");
}
