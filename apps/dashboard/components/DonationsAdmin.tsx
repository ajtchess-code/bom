"use client";
// Admin: how long hosting is paid for, the donors, and the owner's PayPal connection.
import { useState } from "react";
import { centralDate, longDate, money, publicName, type HostingState } from "@bom/shared";
import s from "./DonationsAdmin.module.css";

type Donation = { id: string; source: "PAYPAL" | "MANUAL"; donor_name: string; shown_name: string | null; user_id: string | null; amount: number; currency: string; note: string; donated_at: string; status: "PENDING" | "COUNTED" | "IGNORED" };
type Data = { state: HostingState; donations: Donation[]; approver: string | null; me: string; paypal: { app: string; from: string; checkedAt: string | null; error: string | null } | null };
const nameOf = (d: Donation) => d.shown_name || publicName(d.donor_name);
const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function DonationsAdmin({ initial }: { initial: Data }) {
  const [data, setData] = useState(initial), [busy, setBusy] = useState(""), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [days, setDays] = useState(String(initial.state.days));
  const [cost, setCost] = useState(String(initial.state.cost)), [until, setUntil] = useState(initial.state.paidUntil);
  const [add, setAdd] = useState({ name: "", userId: "", amount: "", date: centralDate(), note: "" });
  const [edit, setEdit] = useState<{ id: string; name: string; amount: string } | null>(null);
  const [pay, setPay] = useState({ clientId: "", secret: "", from: centralDate() }), [setup, setSetup] = useState(false);
  const h = data.state;

  async function send(key: string, method: string, path: string, body: object | null, text: string | ((b: any) => string)) {
    setBusy(key);
    setNote(null);
    try {
      const r = await fetch(`/api/internal/donations${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.message ?? "That did not work. Try again.");
      setData(b);
      setDays(String(b.state.days));
      setCost(String(b.state.cost));
      setUntil(b.state.paidUntil);
      setNote({ ok: true, text: typeof text === "string" ? text : text(b) });
      return true;
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
      return false;
    } finally {
      setBusy("");
    }
  }
  const decide = (d: Donation, body: object, text: string) => send(d.id, "PATCH", `/${d.id}`, body, text);
  // Hosting is paid in dollars, so only dollars add days.
  const inDollars = (d: Donation) => {
    const usd = prompt(`${money(d.amount, d.currency)} from ${d.donor_name}. How much is it in US dollars?`);
    if (usd?.trim()) void decide(d, { status: "COUNTED", amount: usd.trim(), currency: "USD" }, `${nameOf(d)} is on the list.`);
  };
  const waiting = data.donations.filter((d) => d.status === "PENDING"), rest = data.donations.filter((d) => d.status !== "PENDING");

  return (
    <div className={s.page}>
      {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}

      <section className={s.panel}>
        <div className={s.left}>
          <strong>{h.days}</strong>
          <div>
            <h2>{h.days === 1 ? "day" : "days"} of hosting left</h2>
            <p>Paid until {longDate(h.coveredUntil)}. {money(h.balance)} of donations on hand.</p>
            <div className={s.bar} aria-hidden><i style={{ width: `${Math.min(100, (h.days / 90) * 100)}%` }} /></div>
          </div>
        </div>
        <form className={s.fields} onSubmit={(e) => {
          e.preventDefault();
          void send("days", "PUT", "/hosting-days", { days: Number(days) }, "Hosting countdown updated.");
        }}>
          <label>Exact days of hosting left<input type="number" required min="0" max="36500" step="1" value={days} onChange={(e) => setDays(e.target.value)} /></label>
          <button className="primaryButton" disabled={Boolean(busy) || !days || (h.manual && Number(days) === h.days)}>Set days</button>
          {h.manual && <button type="button" className="outlineButton" disabled={Boolean(busy)} onClick={() => void send("days", "PUT", "/hosting-days", { days: null }, "Automatic calculation restored.")}>Use automatic calculation</button>}
        </form>
        <p className={s.quiet}>{h.manual ? "Manual countdown active." : "Calculated from the next bill and donations."} Setting days changes the dashboard and Discord countdown. It drops at midnight Central and stays independent of donations and bills until you switch back.</p>
        <form className={s.fields} onSubmit={(e) => { e.preventDefault(); void send("settings", "PUT", "/settings", { cost, paidUntil: until }, "Saved."); }}>
          <label>Cost per month (USD)<input type="number" min="0.01" step="0.01" required value={cost} onChange={(e) => setCost(e.target.value)} /></label>
          <label>Next bill on<input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          <button className="primaryButton" disabled={Boolean(busy) || (Number(cost) === h.cost && until === h.paidUntil)}>Save</button>
        </form>
        <p className={s.quiet}>On the day of the bill, one month is taken from the donations on hand and the date moves on a month. You cover what is missing.</p>
      </section>

      {waiting.length > 0 && (
        <section className={s.panel}>
          <h2>Waiting for You</h2>
          <ul className={s.list}>
            {waiting.map((d) => (
              <li key={d.id}>
                <span><b>{d.donor_name}</b><small>{when(d.donated_at)}{d.note && ` · ${d.note}`} · shown as {nameOf(d)}</small></span>
                <strong>{money(d.amount, d.currency)}</strong>
                <div className={s.actions}>
                  {d.currency === "USD"
                    ? <button className="primaryButton" disabled={Boolean(busy)} onClick={() => void decide(d, { status: "COUNTED" }, `${nameOf(d)} is on the list.`)}>Count It</button>
                    : <button className="primaryButton" disabled={Boolean(busy)} onClick={() => inDollars(d)}>Count in USD</button>}
                  {d.currency === "USD" && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void decide(d, { status: "COUNTED", shownName: "Anonymous" }, "Counted without the name.")}>Hide Name</button>}
                  <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void decide(d, { status: "IGNORED" }, "Not counted as a donation.")}>Not a Donation</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={s.panel}>
        <h2>Add a Donation</h2>
        <form className={s.fields} onSubmit={async (e) => {
          e.preventDefault();
          if (await send("add", "POST", "", { ...add, userId: add.userId.trim() || null }, `${add.name.trim()} is on the list.`)) setAdd({ name: "", userId: "", amount: "", date: centralDate(), note: "" });
        }}>
          <label>Name<input required maxLength={60} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></label>
          <label>Discord user ID (optional)<input pattern="\d{15,22}" title="The number you get with Copy User ID in Discord" inputMode="numeric" value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })} /></label>
          <label>Amount (USD)<input type="number" min="0.01" step="0.01" required value={add.amount} onChange={(e) => setAdd({ ...add, amount: e.target.value })} /></label>
          <label>Date<input type="date" required value={add.date} onChange={(e) => setAdd({ ...add, date: e.target.value })} /></label>
          <label className={s.wide}>Note for admins (optional)<input maxLength={300} value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} /></label>
          <button className="primaryButton" disabled={Boolean(busy)}>{busy === "add" ? "Adding…" : "Add"}</button>
        </form>
        <p className={s.quiet}>Donations with the same name, or the same Discord user, are added up. With a user ID, the panel shows the member instead of the name.</p>
      </section>

      <section className={s.panel}>
        <h2>All Donations</h2>
        {!rest.length && <p className={s.quiet}>No donations yet.</p>}
        <ul className={s.list}>
          {rest.map((d) => (
            <li key={d.id} data-off={d.status === "IGNORED" || undefined}>
              {edit?.id === d.id ? (
                <form className={s.edit} onSubmit={async (e) => { e.preventDefault(); if (await decide(d, { shownName: edit.name, amount: edit.amount }, "Saved.")) setEdit(null); }}>
                  <input required maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} aria-label="Name" />
                  <input type="number" min="0.01" step="0.01" required value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} aria-label="Amount" />
                  <button className="primaryButton" disabled={Boolean(busy)}>Save</button>
                  <button type="button" className="outlineButton" onClick={() => setEdit(null)}>Cancel</button>
                </form>
              ) : (
                <>
                  <span><b>{nameOf(d)}</b><small>{when(d.donated_at)} · {d.source === "PAYPAL" ? `PayPal, ${d.donor_name}` : "Added by hand"}{d.note && ` · ${d.note}`}{d.status === "IGNORED" && " · not counted"}</small></span>
                  <strong>{money(d.amount, d.currency)}</strong>
                  <div className={s.actions}>
                    {d.currency !== "USD"
                      ? <button className="outlineButton" disabled={Boolean(busy)} onClick={() => inDollars(d)}>Count in USD</button>
                      : d.status === "IGNORED"
                      ? <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void decide(d, { status: "COUNTED" }, `${nameOf(d)} is on the list.`)}>Count It</button>
                      : <button className="outlineButton" disabled={Boolean(busy)} onClick={() => setEdit({ id: d.id, name: nameOf(d), amount: String(d.amount) })}>Edit</button>}
                    {d.source === "MANUAL"
                      ? <button className="outlineButton" disabled={Boolean(busy)} onClick={() => { if (confirm(`Remove ${money(d.amount)} from ${nameOf(d)}?`)) void send(d.id, "DELETE", `/${d.id}`, null, "Removed."); }}>Remove</button>
                      : d.status === "COUNTED" && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void decide(d, { status: "IGNORED" }, "Not counted any more.")}>Do Not Count</button>}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={s.panel}>
        <h2>PayPal</h2>
        {data.paypal && (
          <>
            <p>Connected with app {data.paypal.app}. {data.paypal.checkedAt ? `Last checked ${new Date(data.paypal.checkedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.` : "Not checked yet."} New payments are looked for every 10 minutes, and PayPal can take up to 3 hours to list one.</p>
            {data.paypal.error && <p role="alert" className={s.problem}>{data.paypal.error}</p>}
          </>
        )}
        <p>{data.approver === data.me ? "You get a DM for each payment, and only what you accept is counted." : data.approver ? "Another admin gets a DM for each payment." : "Nobody gets a DM about payments yet."}</p>
        <div className={s.actions}>
          {data.paypal && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void send("check", "POST", "/check", null, (b) => (b.added ? `${b.added} new payment${b.added === 1 ? "" : "s"} found.` : "No new payments."))}>{busy === "check" ? "Checking…" : "Check Now"}</button>}
          {data.approver !== data.me && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => { if (!data.approver || confirm("Send the payment DMs to you instead?")) void send("approver", "PUT", "/approver", null, "You now get the DMs about payments."); }}>Send the DMs to Me</button>}
          <button className="outlineButton" aria-expanded={setup} onClick={() => setSetup(!setup)}>{data.paypal ? "Change Connection" : "Connect PayPal"}</button>
          {data.paypal && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => { if (confirm("Disconnect PayPal? The donations stay on the list.")) void send("off", "DELETE", "/paypal", null, "PayPal is disconnected."); }}>Disconnect</button>}
        </div>
        {setup && (
          <>
            <ol className={s.steps}>
              <li>PayPal only shares payments of Business accounts. In PayPal, a personal account can be changed to one for free, and your PayPal.me link stays the same.</li>
              <li>Open <a href="https://developer.paypal.com/dashboard/applications/live" target="_blank" rel="noreferrer">PayPal Apps &amp; Credentials</a>, switch to Live, and create an app.</li>
              <li>In the app, under Features, tick <b>Transaction Search</b> and save. PayPal can take a few hours to switch it on.</li>
              <li>Copy the client ID and the secret into these fields.</li>
            </ol>
            <form className={s.fields} autoComplete="off" onSubmit={async (e) => { e.preventDefault(); if (await send("paypal", "PUT", "/paypal", pay, "PayPal is connected.")) { setSetup(false); setPay({ ...pay, clientId: "", secret: "" }); } }}>
              <label>Client ID<input required value={pay.clientId} onChange={(e) => setPay({ ...pay, clientId: e.target.value })} autoComplete="off" /></label>
              <label>Secret<input type="password" required value={pay.secret} onChange={(e) => setPay({ ...pay, secret: e.target.value })} autoComplete="new-password" /></label>
              <label>Look for payments since<input type="date" required value={pay.from} onChange={(e) => setPay({ ...pay, from: e.target.value })} /></label>
              <button className="primaryButton" disabled={Boolean(busy)}>{busy === "paypal" ? "Checking…" : "Connect"}</button>
            </form>
            <p className={s.quiet}>The secret is stored encrypted and is only used to read payments. Every payment since the chosen day is sent to you for a decision.</p>
          </>
        )}
      </section>
    </div>
  );
}
