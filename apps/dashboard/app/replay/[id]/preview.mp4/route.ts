import { serve } from "@/lib/replayVideo";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export const GET = async (req: Request, { params }: Context) => serve(req, (await params).id, "preview");
export const HEAD = async (req: Request, { params }: Context) => serve(req, (await params).id, "preview", true);
