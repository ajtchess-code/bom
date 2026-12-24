import "./globals.css";
import "./ui.css";
import "./studio.css";
import type { Metadata } from "next";
import { seasonFor } from "@bom/shared";

export const metadata: Metadata = {
  title: { default: "Band of Misfits", template: "%s · Band of Misfits" },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "64x64" },
      { url: "/branding/defaults/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/branding/defaults/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/branding/defaults/apple-touch-icon.png",
  },
  description:
    "Band of Misfits member portal for World of Sea Battles, Port Battles, the WoSB Wiki, music and server tools.",
};

const themeBootstrap = `(()=>{try{const saved=localStorage.getItem("bom:theme");const theme=saved==="light"||saved==="dark"?saved:(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark");document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;}catch{document.documentElement.dataset.theme="dark";}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-season={seasonFor(new Date(), process.env.BOM_SEASON) ?? undefined} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body>
        <div className="noise" />
        <main>{children}</main>
      </body>
    </html>
  );
}
