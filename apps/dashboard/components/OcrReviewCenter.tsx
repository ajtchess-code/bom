'use client';
import { useEffect, useState } from 'react';
import { api, base, fmt } from './port-battles/helpers';
import css from './OcrReviewCenter.module.css';

const root = '/rankings/ocr';
const modes = {
  pending: 'Needs review',
  unknown: 'Missing guild',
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
const tabs = [
  'Review',
  'Possible matches',
  'Flagged screenshots',
  'Random audit',
  'Aliases',
  'Rescans',
  'History',
  'Accuracy',
];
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
function Screenshot({ row }: { row: any }) {
  const proof = row.ocr_evidence ?? row;
  const ids: string[] = row.image_ids ?? [];
  const sources = ids.filter((id) => proof.images?.includes(id) || proof.crop?.image === id);
  const display = sources.length ? sources : ids;
  return (
    <div>
      {!sources.length && <small>Original image unknown. Showing available battle screenshots.</small>}
      {display.map((id, i) => (
        <details key={id} open={display.length === 1}>
          <summary>Screenshot {i + 1}</summary>
          <Original id={id} battle={row.battle_id} />
        </details>
      ))}
    </div>
  );
}
function Original({ id, battle }: { id: string; battle: string }) {
  const url = base + '/port-battles/' + battle + '/aar/images/' + id;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img
        loading="lazy"
        alt="Open original scoreboard"
        src={url}
        style={{ width: '100%', maxHeight: 540, objectFit: 'contain' }}
      />
    </a>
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
          <small>Name agreement {proof.confidence == null ? 'unknown' : proof.confidence + '%'}</small>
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
              {proof.crop && <Crop id={r.id} />}
              <Screenshot row={r} />
              <p>
                Original read <strong>{proof.raw ?? r.ign}</strong> · {proof.sightings ?? 1} sightings
              </p>
              <small>{proof.alternatives?.join(' · ')}</small>
              <p>
                Current identity <strong>{choices.get(r.player_key) ?? r.player_key}</strong> · {r.match_method}
              </p>
              {r.similar.length > 0 && (
                <div>
                  Similar names{' '}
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
                <input value={search} placeholder="In-game name" onChange={(e) => setSearch(e.target.value)} />
              </label>
              <label>
                Use an existing spelling
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">Keep current spelling</option>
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
                  {i === 1 ? (
                    <select
                      aria-label="Correct guild"
                      value={edit[f] ?? original[f]}
                      onChange={(e) => setEdit({ ...edit, [f]: e.target.value })}
                    >
                      <option value="">Unassigned</option>
                      {data.guildOptions.map((g: string) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      aria-label={'Correct ' + f}
                      value={edit[f] ?? original[f]}
                      type={i > 1 ? 'number' : 'text'}
                      min={0}
                      onChange={(e) => setEdit({ ...edit, [f]: e.target.value })}
                    />
                  )}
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
  guildOptions = [],
  reload,
  running,
  scan,
}: {
  guildOptions?: string[];
  reload: () => Promise<void>;
  running: boolean;
  scan: () => void;
}) {
  const [data, setData] = useState<any>(null);
  const [pairs, setPairs] = useState<any>({ total: 0, pairs: [] });
  const [page, setPage] = useState(0);
  const [flags, setFlags] = useState<any[]>([]);
  const [sample, setSample] = useState<any>(null);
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

  useEffect(() => {
    const abort = new AbortController();
    Promise.all([
      api(root + '/matches?offset=' + page * 10, { signal: abort.signal }),
      api(root + '/flagged', { signal: abort.signal }),
    ])
      .then(([p, f]) => {
        if (!abort.signal.aborted) {
          setPairs(p);
          setFlags(f.items);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [tick, page, running]);
  async function inspect(id?: string) {
    setBusy(true);
    setError('');
    try {
      const res = await api(root + '/sample?' + (id ? 'id=' + id : 'skip=' + (sample?.id ?? '')));
      setSample(res.sample);
      setTab('Random audit');
      if (!res.sample) setMessage('No parsed screenshots available yet.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function reviewBattle(id: string) {
    setFilter('all');
    setOffset(0);
    setQ(id);
    setTab('Review');
  }
  async function audit(ok: boolean) {
    setBusy(true);
    try {
      await api(root + '/sample', {
        method: 'POST',
        body: JSON.stringify({ id: sample.id, version: sample.version, ok }),
      });
      setTick((n) => n + 1);
      setMessage(ok ? 'Screenshot checked.' : 'Flag recorded. Correct the individual rows below.');
      if (ok) await inspect();
      else reviewBattle(sample.battle_id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const save: Save = async (path, body) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await api(path === '/merge' ? '/rankings/merge' : root + path, { method: 'POST', body: JSON.stringify(body) });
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
              if (t === 'Random audit' && !sample) void inspect();
              setTab(t);
              select([]);
              setMessage('');
            }}
          >
            {t}
            {t === 'Possible matches'
              ? ' (' + pairs.total + ')'
              : t === 'Flagged screenshots'
                ? ' (' + flags.length + ')'
                : ''}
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
          {tab === 'Possible matches' && (
            <>
              <p>
                Compare the original screenshots. Keeping one captain permanently combines both histories. Shared
                battles count once and the kept captain wins conflicts.
              </p>
              {!pairs.total && <p>No possible matches found.</p>}
              {pairs.pairs.map(({ a, b }: any) => (
                <article key={a.id + b.id}>
                  <h3>
                    Could {a.name} and {b.name} be the same captain?
                  </h3>
                  <div className={css.columns}>
                    {[a, b].map((r) => (
                      <div key={r.id}>
                        <strong>
                          {r.name} · {r.guild_tag ?? 'No guild'} · {r.n} PBs
                        </strong>
                        <p>
                          {r.port_name} · {fmt(r.starts_at)} · Recorded as {r.raw_ign}
                        </p>
                        {r.crop && <Crop id={r.id} />}
                        <Screenshot row={r} />
                        <button
                          disabled={busy}
                          onClick={() => {
                            const other = r === a ? b : a;
                            if (
                              window.confirm(
                                'Permanently merge ' +
                                  other.name +
                                  ' into ' +
                                  r.name +
                                  '? Shared rows, grades and guild assignments favor ' +
                                  r.name +
                                  '.',
                              )
                            )
                              void save('/merge', {
                                source: other.player_key,
                                target: r.player_key,
                                confirmation: 'MERGE',
                              });
                          }}
                        >
                          Keep {r.name}
                        </button>
                        <button onClick={() => reviewBattle(r.battle_id)}>Review rows</button>
                      </div>
                    ))}
                  </div>
                  <button disabled={busy} onClick={() => void save('/distinct', { a: a.player_key, b: b.player_key })}>
                    Different players
                  </button>
                </article>
              ))}
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <button disabled={(page + 1) * 10 >= pairs.total} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </>
          )}
          {tab === 'Flagged screenshots' && (
            <>
              {!flags.length && <p>No flagged screenshots.</p>}
              {flags.map((r) => (
                <div key={r.id} className={css.row}>
                  <strong>
                    {r.port_name} · {fmt(r.starts_at)}
                  </strong>
                  <span>{r.reasons.join(' · ')}</span>
                  <button disabled={busy} onClick={() => void inspect(r.id)}>
                    Inspect screenshot
                  </button>
                </div>
              ))}
            </>
          )}
          {tab === 'Random audit' && (
            <>
              <div className={css.row}>
                <button disabled={busy} onClick={() => void inspect()}>
                  Another random screenshot
                </button>
                <span>
                  {data.checks.passed} of {data.checks.total} checked screenshot versions passed
                </span>
              </div>
              {sample && (
                <>
                  <h3>
                    {sample.port_name} · {fmt(sample.starts_at)}
                  </h3>
                  <Original id={sample.id} battle={sample.battle_id} />
                  <p>
                    Compare the scoreboard with these battle rows. A star marks a confirmed read from this screenshot.
                    Older AARs may lack image references.
                  </p>
                  <div className={css.columns}>
                    {['ALLY', 'ENEMY'].map((side) => (
                      <div key={side}>
                        <strong>{side}</strong>
                        {sample.rows
                          .filter((r: any) => r.side === side)
                          .map((r: any) => (
                            <div key={r.id}>
                              {r.exact ? '★ ' : ''}
                              {r.ign} · {r.damage.toLocaleString()} damage · {r.kills}/{r.deaths}
                            </div>
                          ))}
                      </div>
                    ))}
                  </div>
                  <div className={css.row}>
                    <button disabled={busy || !sample.rows.length} onClick={() => void audit(true)}>
                      Accurate · next
                    </button>
                    <button disabled={busy} onClick={() => void audit(false)}>
                      Needs corrections
                    </button>
                    <button onClick={() => reviewBattle(sample.battle_id)}>Review battle rows</button>
                  </div>
                </>
              )}
            </>
          )}
          {tab === 'Review' && (
            <>
              <p>
                {data.total.toLocaleString()} rows · Name agreement measures OCR votes. Open a row to check its
                screenshots.
              </p>
              {!data.items.length && <p>No matching rows. Try All rows or another search.</p>}
              {data.items.map((r: any) => (
                <div key={r.id + ':' + r.version} className={css.item}>
                  {r.suggestion ? check(r.id) : <span />}
                  <Editor r={r} data={{ ...data, guildOptions }} save={save} busy={busy} />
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
