import "./globals.css";
import "./ui.css";
import type { Metadata } from "next";
import { seasonFor } from "@bom/shared";

export const metadata: Metadata = {
  title: { default: "Band of Misfits", template: "%s · Band of Misfits" },
  icons: { icon: "/branding/defaults/crest-small.webp" },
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
