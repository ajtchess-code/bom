import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

const root = '/v1/wosb/courier';
const clean = (v: unknown) =>
  typeof v === 'string'
    ? v
        .normalize('NFKC')
        .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
    : '';
const key = (v: string) => clean(v).toLowerCase();
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fields =
  'id,poster_id,poster_name,item,quantity,weight,origin,destination,payment,tax,net,created_at,carrier_id,carrier_name,picked_at,completed_at';
type Run = {
  id: string;
  origin: string;
  destination: string;
  net: string;
  poster_id: string;
  carrier_id: string | null;
  completed_at: string | null;
};
function amount(v: unknown, places: number, max: number) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  if (!/^\d+(\.\d+)?$/.test(s) || (s.split('.')[1]?.length ?? 0) > places || Number(s) > max) return null;
  return s;
}
export function parseContract(b: any) {
  const item = clean(b?.item),
    origin = clean(b?.origin),
    destination = clean(b?.destination);
  const quantity = amount(b?.quantity, 0, 2147483647),
    weight = amount(b?.weight, 3, 999999999999),
    payment = amount(b?.payment, 2, 9999999999999),
    tax = amount(b?.tax, 2, 9999999999999);
  if (
    !item ||
    item.length > 80 ||
    !origin ||
    !destination ||
    Math.max(origin.length, destination.length) > 45 ||
    key(origin) === key(destination)
  )
    return null;
  if (!Number(quantity) || !Number(weight) || !Number(payment) || tax === null || Number(tax) > Number(payment))
    return null;
  return [item, quantity, weight, origin, destination, payment, tax];
}

// At most five carried contracts, so all 120 orderings are inexpensive.
// Minimize empty legs, then favor a longer unbroken chain at the beginning.
export function planRuns(active: Run[], open: Run[]) {
  const joins = (a: Run, b: Run) => key(a.destination) === key(b.origin);
  let best: Run[] = [],
    score = -1;
  function visit(path: Run[], rest: Run[], value: number) {
    if (!rest.length && value > score) {
      best = path;
      score = value;
    }
    for (const r of rest) {
      const bonus = path.length && joins(path[path.length - 1], r) ? 32 + (1 << (5 - path.length)) : 0;
      visit(
        [...path, r],
        rest.filter((other) => other.id !== r.id),
        value + bonus,
      );
    }
  }
  visit([], active, 0);
  return best.map((r, i) => ({
    id: r.id,
    connected: i > 0 && joins(best[i - 1], r),
    next: open
      .filter((o) => joins(r, o) && o.poster_id !== r.carrier_id)
      .sort((a, b) => Number(b.net) - Number(a.net))
      .map((o) => ({ id: o.id, back: key(o.destination) === key(r.origin) })),
  }));
}

type Options = {
  pool: Pool;
  guildId: string;
  userId: (req: any) => string;
  requireMember: (req: any, res: any) => Promise<any>;
  ports: string[];
  itemNames?: () => Promise<string[]>;
};
export function registerCourier(
  app: FastifyInstance,
  { pool, guildId, userId, requireMember, ports, itemNames }: Options,
) {
  async function actor(req: any, res: any) {
    const access = await requireMember(req, res);
    if (!access) return;
    const id = userId(req);
    if (!id || !access.member || access.guestOnly || access.pbOnly || access.public) {
      res.code(403).send({ message: 'Courier requires BOM or alliance membership.' });
      return;
    }
    return { id, name: clean(access.displayName || access.username).slice(0, 80) || id };
  }
  app.get(root, async (req, res) => {
    const me = await actor(req, res);
    if (!me) return;
    const rows = (
      await pool.query<Run>(
        `SELECT ${fields},
   CASE WHEN completed_at IS NULL THEN NULL WHEN dm_sent IS NOT NULL THEN 'sent' WHEN dm_due IS NULL THEN 'failed' ELSE 'pending' END AS notification
   FROM courier_runs WHERE guild_id=$1 AND cancelled_at IS NULL AND (carrier_id IS NULL OR carrier_id=$2 OR poster_id=$2)
   ORDER BY created_at DESC,id`,
        [guildId, me.id],
      )
    ).rows;
    const active = rows.filter((r) => r.carrier_id === me.id && !r.completed_at);
    return {
      me: me.id,
      rows,
      plan: planRuns(
        active,
        rows.filter((r) => !r.carrier_id),
      ),
    };
  });
  app.get(root + '/catalogue', async (req, res) => {
    if (!(await actor(req, res))) return;
    const records = (
      await pool.query(`SELECT DISTINCT name,kind FROM wiki_records WHERE active AND name IS NOT NULL
    AND kind IN ('port_battle_port','trade_port','item','material','trade_good','commodity','resource','consumable','consumable_reference','weapon','ammunition','cargo','good') ORDER BY name`)
    ).rows;
    const names = new Set(ports),
      items = new Set<string>(await itemNames?.().catch(() => []));
    for (const r of records) (r.kind.endsWith('_port') ? names : items).add(r.name);
    return { ports: [...names].sort(), items: [...items] };
  });
  app.post(root, async (req, res) => {
    const me = await actor(req, res);
    if (!me) return;
    const values = parseContract(req.body);
    if (!values)
      return res
        .code(400)
        .send({
          message:
            'Enter an item, a whole quantity, positive weight and payment, two different ports and a tax between zero and payment.',
        });
    const id = randomUUID();
    await pool.query(
      `INSERT INTO courier_runs(id,guild_id,poster_id,poster_name,item,quantity,weight,origin,destination,payment,tax)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, guildId, me.id, me.name, ...values],
    );
    return res.code(201).send({ id });
  });
  app.post<{ Params: { id: string; action: string } }>(root + '/:id/:action', async (req, res) => {
    const me = await actor(req, res);
    if (!me) return;
    const { id, action } = req.params;
    if (!uuid.test(id)) return res.code(400).send({ message: 'Invalid request ID.' });
    const args = [guildId, id, me.id];
    if (action === 'claim') {
      // Retry a slot collision if two clients picked different contracts simultaneously.
      for (let slot = 1; slot <= 5; slot++) {
        try {
          const result = await pool.query(
            `UPDATE courier_runs SET carrier_id=$3,carrier_name=$4,slot=$5,picked_at=now()
      WHERE guild_id=$1 AND id=$2 AND carrier_id IS NULL AND cancelled_at IS NULL AND poster_id<>$3
       AND NOT EXISTS (SELECT 1 FROM courier_runs WHERE guild_id=$1 AND carrier_id=$3 AND slot=$5)
       RETURNING ${fields}`,
            [...args, me.name, slot],
          );
          if (result.rows.length) return result.rows[0];
        } catch (e: any) {
          if (e.constraint !== 'courier_active_slot' || e.code !== '23505') throw e;
        }
      }
      const count = await pool.query(
        'SELECT 1 FROM courier_runs WHERE guild_id=$1 AND carrier_id=$2 AND slot IS NOT NULL',
        [guildId, me.id],
      );
      return res
        .code(409)
        .send({
          message:
            count.rows.length >= 5
              ? 'You already have five runs. Complete or release one first.'
              : 'This request is unavailable or belongs to you.',
        });
    }
    const update =
      action === 'complete'
        ? 'completed_at=now(),slot=NULL,dm_due=now()'
        : action === 'release'
          ? 'carrier_id=NULL,carrier_name=NULL,picked_at=NULL,slot=NULL'
          : action === 'cancel'
            ? 'cancelled_at=now()'
            : null;
    if (!update) return res.code(404).send({ message: 'Unknown courier action.' });
    const owner =
      action === 'cancel' ? 'poster_id=$3 AND carrier_id IS NULL' : 'carrier_id=$3 AND slot IS NOT NULL';
    const result = await pool.query(
      `UPDATE courier_runs SET ${update} WHERE guild_id=$1 AND id=$2 AND cancelled_at IS NULL AND ${owner} RETURNING id`,
      args,
    );
    if (!result.rows.length)
      return res.code(409).send({ message: 'This run changed or the action is unavailable to you.' });
    return { id };
  });
}
