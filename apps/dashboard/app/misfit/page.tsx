import { getSession } from "@/lib/session";
import Device from "./Device";
import styles from "./misfit.module.css";

export const metadata = {
  title: { absolute: "Misfit" },
  manifest: "/misfit/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Misfit" },
  icons: { apple: "/branding/defaults/apple-touch-icon.png", icon: "/branding/defaults/icon-192.png" },
};
export const viewport = { themeColor: "#101722" };

export default async function Misfit() {
  const user = await getSession();
  return (
    <section className={styles.page}>
      <div className={styles.card}>
        <img src="/branding/defaults/icon-192.png" alt="Band of Misfits" width="112" height="112" />
        <h1>Misfit</h1>
        <Device name={user?.globalName || user?.username || null} />
      </div>
    </section>
  );
}
