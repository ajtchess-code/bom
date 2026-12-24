import MisfitPage from "@/components/MisfitPage";
import { misfitInstaller } from "@/lib/misfitInstaller";
import { misfitRelease } from "@/lib/misfitRelease";

export const dynamic = "force-dynamic";
export default async function Page() {
  const { version, sha256 } = await misfitInstaller().catch(() => misfitRelease);
  return <MisfitPage release={{ file: misfitRelease.file, version, sha256 }} />;
}
