"use client";
import { useEffect, useState } from "react";
import { invitePreview } from "@bom/shared";
import { languages } from "@/lib/misfitText";

export default function MisfitPreview({ battle }: { battle?: Parameters<typeof invitePreview>[0] }) {
  const [lang, setLang] = useState("en"),
    [zone, setZone] = useState("UTC");
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const { title, body } = invitePreview(
    battle ?? { port_name: "Aruba", attacker: "BOM", defender: "DVS", starts_at: "2030-05-18T23:00:00Z" },
    lang,
    zone,
  );
  return (
    <div style={{ maxWidth: 440, marginBlock: 16 }}>
      <label>
        {battle ? "Push preview" : "Sample push notification"}
        <select value={lang} onChange={(e) => setLang(e.target.value)}>
          {Object.entries(languages).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          padding: 16,
          background: "#202833",
          color: "#fafafa",
          borderRadius: 20,
          marginBlock: 10,
          overflowWrap: "anywhere",
        }}
      >
        <img alt="" width={46} height={46} src="/branding/defaults/icon-192.png" />
        <div>
          <div style={{ color: "#ced5df", fontSize: 12 }}>Misfit · now</div>
          <strong>{title}</strong>
          <div style={{ fontSize: 14 }}>{body}</div>
        </div>
      </div>
      <small>
        Shown in your time zone. Each device uses its saved language and time zone. Layout varies by phone.
      </small>
    </div>
  );
}
