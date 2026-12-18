'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import css from './courier.module.css';

type Run = {
  id: string;
  poster_id: string;
  poster_name: string;
  carrier_id: string | null;
  carrier_name: string | null;
  origin: string;
  destination: string;
  item: string;
  quantity: number;
  weight: string;
  payment: string;
  tax: string;
  net: string;
  created_at: string;
  completed_at: string | null;
  notification: 'sent' | 'failed' | 'pending' | null;
};
type Board = {
  me: string;
  rows: Run[];
  plan: { id: string; connected: boolean; next: { id: string; back: boolean }[] }[];
};
type Action = 'claim' | 'complete' | 'cancel' | 'release';
const root = '/api/internal/wosb/courier';
const fmt = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });
const money = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const stamp = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const cents = (s: string) => Math.round(Number(s || 0) * 100);
async function request(path = '', body?: object) {
  const r = await fetch(
    root + path,
    body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' },
  );
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw Error(data?.message || 'Unable to reach Courier. Refresh to check your runs.');
  return data;
}
const tabs = ['Open requests', 'My runs', 'My requests', 'Completed'] as const;
type Tab = (typeof tabs)[number];

export default function Courier() {
  const [board, setBoard] = useState<Board | null>(null);
  const [catalogue, setCatalogue] = useState<{ ports: string[]; items: string[] }>({ ports: [], items: [] });
  const [tab, setTab] = useState<Tab>('Open requests');
  const [posting, setPosting] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [filter, setFilter] = useState('');
  const [pay, setPay] = useState('');
  const [tax, setTax] = useState('0');
  const rev = useRef(0);
  const load = useCallback(async () => {
    const n = ++rev.current;
    try {
      const data = await request();
      if (n === rev.current) {
        setBoard(data);
        setOffline(false);
      }
    } catch {
      if (n === rev.current) setOffline(true);
    }
  }, []);
  useEffect(() => {
    void load();
    void request('/catalogue')
      .then(setCatalogue)
      .catch(() => {});
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const timer = setInterval(refresh, 12000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      rev.current++;
    };
  }, [load]);
  function choose(t: Tab) {
    setTab(t);
    setFilter('');
    setError('');
    setNotice('');
  }
  async function mutate(path: string, body: object, msg: string, t: Tab) {
    if (pending) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await request(path, body);
      if (!path) {
        setPosting(false);
        setPay('');
        setTax('0');
      }
      choose(t);
      setNotice(msg);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load();
      setPending(false);
    }
  }
  const net = cents(pay) - cents(tax);
  function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    void mutate('', values, 'Request posted. The Discord board updates automatically.', 'My requests');
  }
  if (!board)
    return (
      <section className={css.wrap}>
        {offline ? (
          <p role="alert">
            Courier is unavailable. <button onClick={() => void load()}>Retry</button>
          </p>
        ) : (
          'Loading Courier…'
        )}
      </section>
    );
  const { rows, me, plan } = board;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const active = plan.map((p) => byId.get(p.id)!);
  const mine = rows.filter((r) => r.poster_id === me);
  const open = rows.filter((r) => !r.carrier_id);
  const done = rows
    .filter((r) => r.carrier_id === me && r.completed_at)
    .sort((a, b) => b.completed_at!.localeCompare(a.completed_at!));
  const list = tab === 'My runs' ? active : tab === 'My requests' ? mine : tab === 'Completed' ? done : open;
  const matches = list.filter(
    (r) =>
      !filter ||
      [r.item, r.origin, r.destination, r.poster_name, r.carrier_name]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
  );
  const total = (group: Run[]) => money(group.reduce((a, r) => a + cents(r.net), 0) / 100);
  const full = active.length >= 5;
  function act(r: Run, action: Action) {
    const route = r.origin + ' → ' + r.destination;
    const messages = {
      claim: 'Reserved. Accept the corresponding contract in game.',
      complete: 'Delivery recorded. The poster’s Discord DM has been queued.',
      release: 'Released to the open board.',
      cancel: 'Request removed from the board.',
    };
    if (
      action !== 'claim' &&
      !window.confirm(
        {
          complete: 'Mark delivered and notify the poster by Discord DM?',
          cancel: 'Remove this listing from Courier?',
          release: 'Return this listing to the open board?',
        }[action] +
          '\n' +
          route +
          ' · ' +
          r.item,
      )
    )
      return;
    void mutate(
      '/' + r.id + '/' + action,
      {},
      messages[action],
      action === 'claim' ? 'My runs' : action === 'complete' ? 'Completed' : tab,
    );
  }
  const pickup = (r: Run) => (
    <button className={css.primary} disabled={pending || full} onClick={() => act(r, 'claim')}>
      {full ? '5 / 5 active' : 'Pick up'}
    </button>
  );
  return (
    <section className={css.wrap} aria-label="Courier">
      <header className={css.hero}>
        <div>
          <div className={css.eyebrow}>BOM &amp; Alliance</div>
          <h1>Courier</h1>
          <p>Reserve a run here. Accept and deliver it in game, then mark it complete.</p>
        </div>
        <button
          className={css.primary}
          onClick={() => {
            setPosting(!posting);
            setError('');
            setNotice('');
            setPay('');
            setTax('0');
          }}
          disabled={pending}
          aria-expanded={posting}
        >
          {posting ? 'Close form' : '+ Post request'}
        </button>
      </header>
      <div className={css.totals}>
        {[
          [active.length + ' / 5', 'Active runs'],
          [total(active), 'Net in transit'],
          [fmt(done.length), 'Delivered'],
          [total(done), 'Net earned'],
        ].map(([value, title]) => (
          <div key={title}>
            <strong>{value}</strong>
            <small>{title}</small>
          </div>
        ))}
      </div>
      {posting && (
        <form className={css.form} onSubmit={post}>
          <h2>List an in-game contract</h2>
          <datalist id="cargo">
            {[...new Set([...catalogue.items, ...rows.map((r) => r.item)])].map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <datalist id="ports">
            {[...new Set([...catalogue.ports, ...rows.flatMap((r) => [r.origin, r.destination])])].map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <label className={css.wide}>
            Item
            <input name="item" list="cargo" placeholder="Choose or type any item" maxLength={80} required />
          </label>
          <label>
            Quantity
            <input name="quantity" type="number" min="1" max="2147483647" step="1" required />
          </label>
          <label>
            Total weight
            <input name="weight" type="number" min="0.001" step="0.001" required />
          </label>
          <label className={css.wide}>
            Pickup port
            <input name="origin" list="ports" maxLength={45} placeholder="Leaving from" required />
          </label>
          <label className={css.wide}>
            Delivery port
            <input name="destination" list="ports" maxLength={45} placeholder="Going to" required />
          </label>
          <label>
            Payment
            <input
              name="payment"
              type="number"
              min="0.01"
              step="0.01"
              value={pay}
              onChange={(e) => setPay(e.target.value)}
              required
            />
          </label>
          <label>
            Tax amount
            <input
              name="tax"
              type="number"
              min="0"
              max={pay || undefined}
              step="0.01"
              value={tax}
              onChange={(e) => setTax(e.target.value)}
              required
            />
          </label>
          <output aria-live="polite">
            {net < 0 ? 'Tax exceeds payment' : 'Courier earns ' + money(net / 100)}
          </output>
          <button className={css.primary} disabled={pending || net < 0}>
            Publish request
          </button>
        </form>
      )}
      {offline && (
        <p role="alert">
          Updates paused. <button onClick={() => void load()}>Refresh</button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className={css.tools}>
        <nav aria-label="Courier views">
          {tabs.map((t, i) => (
            <button key={t} aria-pressed={t === tab} onClick={() => choose(t)}>
              {t} · {[open, active, mine, done][i].length}
            </button>
          ))}
        </nav>
        {tab !== 'My runs' && (
          <input
            type="search"
            aria-label="Search courier listings"
            placeholder="Item, port or player"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
      </div>
      {tab === 'My runs' && active.length > 0 && (
        <p>Ordered to minimize empty trips. Open connections are sorted by net pay.</p>
      )}
      {!matches.length && (
        <div className={css.empty}>
          {filter
            ? 'No matching runs.'
            : {
                'Open requests': 'No cargo waiting. Post an in-game contract to get started.',
                'My runs': 'Pick up an open request here or on Discord.',
                'My requests': 'Your posted requests will appear here.',
                Completed: 'Your delivered cargo and net earnings will appear here.',
              }[tab]}
        </div>
      )}
      {matches.map((r, i) => {
        const leg = tab === 'My runs' ? plan[i] : undefined;
        return (
          <article key={r.id} className={css.card}>
            {leg && (
              <div className={css.eyebrow}>
                Leg {i + 1} {i > 0 && (leg.connected ? ' · Same port pickup' : ' · Sail to pickup')}
              </div>
            )}
            <div className={css.line}>
              <div className={css.main}>
                <h2>
                  {r.origin} <span>→</span> {r.destination}
                </h2>
                <b>
                  {fmt(r.quantity)} × {r.item}
                </b>{' '}
                · {fmt(r.weight)} total weight
                <small>
                  Posted by {r.poster_name} · {stamp(r.created_at)}
                </small>
                {r.carrier_id && (
                  <small>
                    {r.completed_at ? 'Delivered' : 'In transit'} · {r.carrier_name}
                    {r.completed_at && ' · ' + stamp(r.completed_at)}
                  </small>
                )}
                {r.notification && (
                  <small>Discord DM {r.notification === 'failed' ? 'undeliverable' : r.notification}</small>
                )}
              </div>
              <div className={css.pay}>
                <strong>{money(r.net)} net</strong>
                <small>
                  {money(r.payment)} payment − {money(r.tax)} tax
                </small>
              </div>
              {!r.carrier_id &&
                (r.poster_id === me ? (
                  <button disabled={pending} onClick={() => act(r, 'cancel')}>
                    Cancel request
                  </button>
                ) : (
                  pickup(r)
                ))}
              {leg && (
                <div className={css.actions}>
                  <button disabled={pending} className={css.primary} onClick={() => act(r, 'complete')}>
                    Mark complete
                  </button>
                  <button disabled={pending} onClick={() => act(r, 'release')}>
                    Release
                  </button>
                </div>
              )}
            </div>
            {leg && leg.next.length > 0 && (
              <div className={css.next}>
                <b>More cargo leaving {r.destination}</b>
                {leg.next.map((n) => {
                  const o = byId.get(n.id)!;
                  return (
                    <div className={css.line} key={n.id}>
                      <div className={css.main}>
                        {n.back ? 'Return to ' : 'Continue to '}
                        <b>{o.destination}</b> · {money(o.net)} net
                        <small>
                          {fmt(o.quantity)} × {o.item} · {fmt(o.weight)} weight · {o.poster_name}
                        </small>
                      </div>
                      {pickup(o)}
                    </div>
                  );
                })}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
