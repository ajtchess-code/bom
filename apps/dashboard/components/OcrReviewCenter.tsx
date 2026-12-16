'use client';
import { useEffect, useState } from 'react';
import { api, base, fmt } from './port-battles/helpers';
import css from './OcrReviewCenter.module.css';

const root = '/rankings/ocr';
const modes = {
  pending: 'Needs review',
  unknown: 'Unrecognized',
  low: 'Low confidence',
  duplicates: 'Possible duplicates',
  suggestions: 'Suggestions',
  stats: 'Damage and K/D',
  all: 'All rows',
};
const fields = {
  ign: 'Player name',
  identity: 'Identity',
  guild_tag: 'Guild',
  damage: 'Damage',
  kills: 'Kills',
  deaths: 'Deaths',
};
const label = (r: any) => ({ id: r.id, version: r.version, battleId: r.battle_id });
const suggested = (r: any) => ({ ...label(r), target: r.suggestion.player_key, name: r.suggestion.name });
const tabs = ['Review', 'Aliases', 'Rescans', 'History', 'Accuracy'];
type Save = (path: string, body: any) => Promise<void>;

function Crop({ id }: { id: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <small>Crop unavailable. Rescan the original image.</small>
  ) : (
    <img
      loading="lazy"
      className={css.crop}
      src={base + root + '/crop/' + id}
      alt="Original scoreboard name"
      onError={() => setFailed(true)}
    />
  );
}
function Editor({ r, data, save, busy }: { r: any; data: any; save: Save; busy: boolean }) {
  const [edit, setEdit] = useState<Record<string, any>>({});
  const [target, setTarget] = useState('');
  const [search, setSearch] = useState('');
  const [expected, setExpected] = useState('');
  const [duplicates, setDuplicates] = useState('0');
  const [editing, setEditing] = useState(false);
  const [audit, setAudit] = useState(false);
  const choices = new Map<string, string>();
  for (const c of [...r.similar, ...data.known.filter((c: any) => c.side === r.side)])
    choices.set(c.player_key, c.name);
  for (const m of data.members) choices.set(m.user_id, m.name);
  const original: Record<string, any> = {
    name: r.ign,
    guildTag: r.guild_tag ?? '',
    damage: r.damage,
    kills: r.kills,
    deaths: r.deaths,
  };
  const entries = Object.keys(original);
  const proof = r.ocr_evidence;
  return (
    <div className={css.entry}>
      <div className={css.row}>
        <div>
          <strong>{r.ign}</strong> {r.guild_tag && <small>[{r.guild_tag}]</small>}
          <br />
          <small>
            {r.port_name} · {r.side} · {fmt(r.starts_at)}
          </small>
        </div>
        <div>
          {Number(r.damage).toLocaleString()} damage · {r.kills}/{r.deaths}
          <br />
          <small>
            Name agreement {proof.confidence == null ? 'unknown' : proof.confidence + '%'} · Identity{' '}
            {Math.round(+r.match_confidence * 100)}%
          </small>
        </div>
        <button onClick={() => setEditing(!editing)} aria-expanded={editing}>
          {editing ? 'Close' : 'Review'}
        </button>
      </div>
      <div className={css.tags}>
        {r.flags.map((f: string) => (
          <span key={f}>{f}</span>
        ))}
        {Object.keys(r.ocr_verified).length > 0 && (
          <small>Verified fields · {Object.keys(r.ocr_verified).join(', ')}</small>
        )}
      </div>
      {r.suggestion && (
        <p>
          Suggested captain <b>{r.suggestion.name}</b> · {r.suggestion.n} prior battles
        </p>
      )}
      {editing && (
        <>
          <div className={css.columns}>
            <div>
              {proof.crop ? <Crop id={r.id} /> : <p>No local crop stored. A local rescan can add one.</p>}
              <p>
                Original read <strong>{proof.raw ?? r.ign}</strong> · {proof.sightings ?? 1} sightings
              </p>
              <small>{proof.alternatives?.join(' · ')}</small>
              <p>
                Current identity <strong>{choices.get(r.player_key) ?? r.player_key}</strong> · {r.match_method}
              </p>
              {r.similar.length > 0 && (
                <div>
                  Similar profiles{' '}
                  {r.similar.map((c: any) => (
                    <button
                      key={c.player_key}
                      onClick={() => {
                        setTarget(c.player_key);
                        setSearch('');
                        setEdit({ ...edit, name: c.name });
                      }}
                    >
                      {c.name} ({c.n})
                    </button>
                  ))}
                </div>
              )}
              <label>
                Find a captain
                <input value={search} placeholder="Name or Discord ID" onChange={(e) => setSearch(e.target.value)} />
              </label>
              <label>
                Assign identity
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">Keep current assignment</option>
                  {[...choices]
                    .filter(
                      ([key, name]) =>
                        key === target || (name + ' ' + key).toLowerCase().includes(search.toLowerCase()),
                    )
                    .sort(([key]) => (key === target ? -1 : 0))
                    .slice(0, 100)
                    .map(([key, name]) => (
                      <option key={key} value={key}>
                        {name} · {key}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div>
              <small>Check only fields you verified against the screenshot. Editing a value checks it.</small>
              {entries.map((f, i) => (
                <div className={css.field} key={f}>
                  <label>
                    <input
                      type="checkbox"
                      checked={f in edit}
                      onChange={(e) => {
                        const next = { ...edit };
                        if (e.target.checked) next[f] = original[f];
                        else delete next[f];
                        setEdit(next);
                      }}
                    />
                    {['Name', 'Guild', 'Damage', 'Kills', 'Deaths'][i]}
                  </label>
                  <input
                    aria-label={'Correct ' + f}
                    value={edit[f] ?? original[f]}
                    type={i > 1 ? 'number' : 'text'}
                    min={0}
                    onChange={(e) => setEdit({ ...edit, [f]: e.target.value })}
                  />
                </div>
              ))}
              <button
                className="goldButton"
                disabled={
                  busy || (!target && !Object.keys(edit).length) || entries.slice(2).some((f) => edit[f] === '')
                }
                onClick={() => {
                  const changes = { ...edit };
                  for (const f of entries.slice(2)) if (f in changes) changes[f] = Number(changes[f]);
                  if (target) changes.target = target;
                  void save('/correct', { items: [{ ...label(r), ...changes }] });
                }}
              >
                Save reviewed fields
              </button>
              <p>
                <small>
                  Verifying a name or identity teaches this spelling for future battles on this side. Conflicting
                  matches stay in review.
                </small>
              </p>
            </div>
          </div>
          <button onClick={() => setAudit(!audit)}>Audit battle row count</button>
          {audit && (
            <div className={css.row}>
              <span>{r.detected} rows detected across both sides</span>
              <label>
                Expected unique rows
                <input type="number" min={1} value={expected} onChange={(e) => setExpected(e.target.value)} />
              </label>
              <label>
                Duplicate rows
                <input type="number" min={0} value={duplicates} onChange={(e) => setDuplicates(e.target.value)} />
              </label>
              <button
                disabled={busy || !expected || duplicates === ''}
                onClick={() =>
                  void save('/correct', {
                    audit: { battleId: r.battle_id, expected: +expected, duplicates: +duplicates },
                  })
                }
              >
                Record counts
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function OcrReviewCenter({
  reload,
  running,
  scan,
}: {
  reload: () => Promise<void>;
  running: boolean;
  scan: () => void;
}) {
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState('Review');
  const [filter, setFilter] = useState('pending');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [selected, select] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    select([]);
    const t = setTimeout(
      () =>
        api(root + '?' + new URLSearchParams({ q, filter, offset: String(offset) }), { signal: abort.signal })
          .then((d) => {
            if (!abort.signal.aborted) {
              setData(d);
              setError('');
            }
          })
          .catch((e) => {
            if (!abort.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!abort.signal.aborted) setLoading(false);
          }),
      180,
    );
    return () => {
      abort.abort();
      clearTimeout(t);
    };
  }, [q, filter, offset, tick, running]);
  const save: Save = async (path, body) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await api(root + path, { method: 'POST', body: JSON.stringify(body) });
      setMessage('Saved. The rankings have been refreshed.');
      select([]);
      setTick((n) => n + 1);
      await reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const history = (mode: string, ids: string[], allowLoss = false) => {
    if (
      window.confirm(
        (mode === 'apply' ? 'Apply' : mode === 'undo' ? 'Undo' : 'Discard') +
          ' ' +
          ids.length +
          ' battle change(s)?' +
          (allowLoss ? ' This will remove rows from the published scoreboard.' : ''),
      )
    )
      void save('/history', { mode, ids, allowLoss });
  };
  const check = (id: string) => (
    <input
      aria-label="Select for bulk action"
      type="checkbox"
      checked={selected.includes(id)}
      onChange={(e) => select(e.target.checked ? [...selected, id] : selected.filter((s) => s !== id))}
    />
  );
  const previews = data?.actions.filter((a: any) => a.status === 'preview') ?? [];
  const jobs = tab === 'Rescans' ? previews : (data?.actions.filter((a: any) => a.status === 'applied') ?? []);
  const bulk = data?.items.filter((r: any) => r.suggestion && selected.includes(r.id)) ?? [];
  const counts = data?.metrics.counts;
  return (
    <section className={css.center} aria-label="OCR Review Center">
      <div className={css.row}>
        <h2>OCR Review Center</h2>
        <button disabled={loading || busy} onClick={() => setTick((n) => n + 1)}>
          Refresh
        </button>
      </div>
      <nav className={css.tabs}>
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t);
              select([]);
              setMessage('');
            }}
          >
            {t}
            {t === 'Rescans' && previews.length ? ' (' + previews.length + ')' : ''}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className={css.warning}>
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {tab === 'Review' && (
        <div className={css.row}>
          <select
            aria-label="Filter rows"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
          >
            {Object.entries(modes).map(([key, text]) => (
              <option value={key} key={key}>
                {text}
              </option>
            ))}
          </select>
          <input
            type="search"
            placeholder="Player, port, guild or ID"
            aria-label="Search scoreboard rows"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOffset(0);
            }}
          />
          {!!bulk.length && (
            <button
              disabled={busy || loading}
              onClick={() => {
                if (window.confirm('Learn and apply ' + bulk.length + ' selected name and identity corrections?'))
                  void save('/correct', { items: bulk.map(suggested) });
              }}
            >
              Approve selected ({bulk.length})
            </button>
          )}
        </div>
      )}
      {loading && <p>Loading review data…</p>}
      {data && !loading && (
        <>
          {tab === 'Review' && (
            <>
              <p>
                {data.total.toLocaleString()} rows · Name agreement measures OCR votes. Identity confidence measures
                roster matching.
              </p>
              {!data.items.length && <p>No matching rows. Try All rows or another search.</p>}
              {data.items.map((r: any) => (
                <div key={r.id + ':' + r.version} className={css.item}>
                  {r.suggestion ? check(r.id) : <span />}
                  <Editor r={r} data={data} save={save} busy={busy} />
                </div>
              ))}
              <div className={css.row}>
                <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 40))}>
                  Previous
                </button>
                <span>Page {1 + offset / 40}</span>
                <button disabled={offset + 40 >= data.total} onClick={() => setOffset(offset + 40)}>
                  Next
                </button>
              </div>
            </>
          )}
          {tab === 'Aliases' && (
            <>
              <p>
                Verified readings are scoped to allies or enemies. Undo an officer review in History to remove its
                learned corrections.
              </p>
              {!data.aliases.length && <p>No learned aliases yet.</p>}
              {data.aliases.map((a: any) => (
                <div key={a.action_id + a.raw_key + a.side} className={css.line}>
                  <span>
                    {a.side} · {a.raw_name}
                  </span>
                  <strong>→ {a.canonical}</strong>
                  <small>{a.player_key}</small>
                  {a.ambiguous && <strong className={css.warning}>Conflicting assignments</strong>}
                </div>
              ))}
            </>
          )}
          {(tab === 'History' || tab === 'Rescans') && (
            <>
              {tab === 'Rescans' ? (
                <>
                  <p>
                    Generate previews without replacing published scores. Review each comparison before applying. New
                    scans supersede older previews.
                  </p>
                  <div className={css.row}>
                    <button
                      disabled={running || busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Reprocess all battle screenshots? This can take time and may use the configured vision provider.',
                          )
                        )
                          scan();
                      }}
                    >
                      {running ? 'Scanning…' : 'Preview all battles'}
                    </button>
                    {!!selected.length && (
                      <button
                        disabled={busy || running || selected.length > 100}
                        onClick={() => history('apply', selected)}
                      >
                        Apply selected ({selected.length})
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p>Undo restores a battle to its previous state. Undo newer changes to the same battle first.</p>
              )}
              {!jobs.length && <p>{tab === 'History' ? 'No recorded changes.' : 'No previews waiting.'}</p>}
              {jobs.map((a: any) => {
                const s = a.summary;
                const loss = !!s.warnings.length;
                const preview = a.status === 'preview';
                return (
                  <div key={a.id} className={css.entry}>
                    <div className={css.row}>
                      {preview && !loss && !s.blocked && check(a.id)}
                      <strong>
                        {a.port_name} · {a.kind === 'scan' ? 'OCR scan' : 'Officer review'}
                      </strong>
                      <small>
                        {fmt(a.created_at)} · {a.actor}
                      </small>
                      <span>
                        {s.before} → {s.after} rows
                      </span>
                      {preview ? (
                        <>
                          <button
                            disabled={busy || running || s.blocked}
                            onClick={() => history('apply', [a.id], loss)}
                          >
                            Apply
                          </button>
                          <button disabled={busy} onClick={() => history('discard', [a.id])}>
                            Discard
                          </button>
                        </>
                      ) : (
                        <button disabled={busy} onClick={() => history('undo', [a.id])}>
                          {a.kind === 'scan' ? 'Roll back' : 'Undo review'}
                        </button>
                      )}
                    </div>
                    {loss && <p className={css.warning}>{s.warnings.join(' · ')}</p>}
                    {s.blocked && (
                      <p className={css.warning}>Blocked to preserve verified rows · {s.protectedNames.join(', ')}</p>
                    )}
                    <details>
                      <summary>{s.changes.length} changed rows</summary>
                      {s.changes.map((c: any, i: number) => (
                        <div className={css.line} key={i}>
                          <b>
                            {c.side} · {c.name}
                          </b>
                          <span>{c.type}</span>
                          <small>
                            {c.diff.map(([f, x, y]: any[]) => f + ' ' + (x ?? '—') + ' → ' + (y ?? '—')).join(' · ')}
                          </small>
                        </div>
                      ))}
                    </details>
                  </div>
                );
              })}
            </>
          )}
          {tab === 'Accuracy' && (
            <>
              <p>
                Based on the first officer check of each field. Reviewed rows may contain more errors than the full
                archive.
              </p>
              <div className={css.metrics}>
                {Object.entries(fields).map(([k, f]) => {
                  const m = data.metrics.fields[k];
                  return (
                    <div key={k}>
                      {f}
                      <strong>{m?.checked ? ((100 * m.correct) / m.checked).toFixed(1) + '%' : '—'}</strong>
                      <small>
                        {m?.correct ?? 0} correct of {m?.checked ?? 0} checked
                      </small>
                    </div>
                  );
                })}
                <div>
                  Missing rows<strong>{counts.missing}</strong>
                  <small>of {counts.expected} expected</small>
                </div>
                <div>
                  Duplicate rows<strong>{counts.duplicates}</strong>
                  <small>of {counts.detected} detected</small>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
