export type Emoji = { id: string; name: string; animated: boolean };
export type Server = { id: string; name: string; icon: string | null; emojis: Emoji[] };
export type Context = {
  server: { name: string; roleIcons: boolean; roleGradients: boolean };
  me: { name: string; avatar: string };
  servers: Server[];
  stickers: { id: string; name: string; format: number }[];
  sounds: { id: string; name: string; volume: number; emoji: Picked | null }[];
  free: { sound: number; emoji: number; animated: number; sticker: number };
  rolesOpen: boolean;
};
/** One of the server's emojis, or a standard one. */
export type Picked = { id: string; name: string; animated: boolean } | { char: string; name: string };
/** The chosen square, in pixels of the picture after turning and mirroring. */
export type Edit = { x: number; y: number; size: number; rotate: 0 | 90 | 180 | 270; flip: boolean };
export type Ready = { data: string; mime: string; animated: boolean; trimmed: boolean; bytes: number; edge: number };

export async function api<T = any>(path: string, body?: object): Promise<T> {
  const r = await fetch("/api/internal/membership" + path, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(answer.error ?? answer.message ?? "That did not work. Try again.");
  return answer;
}
export const emojiUrl = (e: { id: string; animated: boolean }, size = 64) =>
  `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? "gif" : "png"}?size=${size}`;
export const MOST = 8 * 1024 * 1024;
export const toBase64 = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(Error("This file could not be read."));
    reader.readAsDataURL(file);
  });
/** Checks a chosen file, and returns its size in pixels as the browser shows it. */
export async function openPicture(file: File) {
  if (!/^image\/(png|apng|jpeg|gif|webp)$/.test(file.type)) throw Error("Choose a PNG, APNG, JPG or GIF.");
  if (file.size > MOST) throw Error("Choose a file under 8 MB.");
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url;
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw Error("This picture could not be opened.");
  }
  return { file, url, width: image.naturalWidth, height: image.naturalHeight };
}
export type Opened = Awaited<ReturnType<typeof openPicture>>;
export const kilobytes = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
/** A name that Discord accepts, made from a file name. */
export const nameFrom = (file: string, max = 32) => file.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max);
