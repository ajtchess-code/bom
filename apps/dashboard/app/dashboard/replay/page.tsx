import { replayRelease } from "@/lib/replayRelease";
import ReplayPage from "@/components/ReplayPage";
export const metadata = { title: "Misfit Replay" };
export const dynamic = "force-dynamic";
export default async function Page() {
  return <ReplayPage release={await replayRelease()} />;
}
