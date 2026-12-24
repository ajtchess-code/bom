import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getClip, hosted, member, online, type Clip } from "@/lib/replay";
import { getSession } from "@/lib/session";
import ClipPlayer from "@/components/ClipPlayer";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };

const site = () => (process.env.PUBLIC_DASHBOARD_URL ?? "https://dashboard.bandofmisfits.org").replace(/\/$/, "");
const length = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}` : `${s} s`);
const playable = (clip: Clip) => clip.preview > 0 || (clip.ready > 0 && online(clip.device));

/** Discord looks at a link once, so give a clip saved a moment ago time to become playable. */
async function load(id: string) {
  let clip = await getClip(id);
  const crawler = /Discordbot|Twitterbot|facebookexternalhit|TelegramBot|Slackbot/i.test((await headers()).get("user-agent") ?? "");
  for (let i = 0; crawler && i < 16 && clip && !playable(clip) && Date.now() - clip.created < 180000; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    clip = await getClip(id);
  }
  return clip;
}

export async function generateViewport({ params }: Props): Promise<Viewport> {
  // Discord colours the edge of the embed with this.
  return { themeColor: (await getClip((await params).id))?.accent ?? "#5865f2" };
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const clip = await load((await params).id);
  if (!clip) return { title: "Clip not found", robots: { index: false } };
  const base = `${site()}/replay/${clip.id}`;
  const description = `${clip.name} · ${length(clip.seconds)}${clip.previewSeconds && clip.previewSeconds < clip.seconds ? ` · Plays the last ${length(clip.previewSeconds)} here, open for all of it` : ""}`;
  const width = 1280, height = Math.max(2, Math.round((1280 * clip.height) / clip.width / 2) * 2);
  const video = `${base}/preview.mp4`;
  return {
    title: clip.title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      type: "video.other", siteName: "Misfit Replay", title: clip.title, description, url: base,
      images: [{ url: `${base}/thumb.jpg`, width, height }],
      videos: playable(clip) ? [{ url: video, secureUrl: video, type: "video/mp4", width, height }] : undefined,
    },
    twitter: { card: "summary_large_image", title: clip.title, description, images: [`${base}/thumb.jpg`] },
  };
}
export default async function ClipPage({ params }: Props) {
  const clip = await getClip((await params).id);
  if (!clip) notFound();
  const user = await getSession();
  return (
    <ClipPlayer
      id={clip.id} title={clip.title} name={clip.name} created={clip.created} seconds={length(clip.seconds)}
      live={(online(clip.device) && clip.bytes > 0) || hosted(clip) > 0} member={Boolean(user && (await member(user.id).catch(() => false)))} preview={playable(clip)} previewSeconds={length(clip.previewSeconds)}
      partial={clip.previewSeconds < clip.seconds} accent={clip.accent}
    />
  );
}
