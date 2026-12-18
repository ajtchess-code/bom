import { createHash } from 'node:crypto';
import {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  MessageFlags,
  escapeMarkdown,
  type Client,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Pool } from 'pg';

export const channelId = '1583271014778019890';
const plain = (s: string) => s.replace(/@/g, '＠').replace(/</g, '‹').replace(/>/g, '›');
const safe = (s: string) => escapeMarkdown(plain(s));
const fmt = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });
const short = (v: string, n: number) =>
  v.length <= n ? v : v.slice(0, n - 1).replace(/[\ud800-\udbff]$/, '') + '…';
type Listing = {
  id: string;
  origin: string;
  destination: string;
  quantity: number;
  item: string;
  weight: string;
  net: string;
  poster_name: string;
};
export function courierMessages(runs: Listing[], base: string) {
  const pages: { body: string; rows: Listing[]; offset: number }[] = [{ body: '', rows: [], offset: 0 }];
  for (const [i, r] of runs.entries()) {
    const line = `**${i + 1} · ${safe(r.origin)} → ${safe(r.destination)}**  ·  **${fmt(r.net)}** net\n${fmt(r.quantity)} × ${safe(r.item)}  ·  ${fmt(r.weight)} weight  ·  ${safe(r.poster_name)}\n\n`;
    let page = pages[pages.length - 1];
    if (page.body.length + line.length > 3800 || page.rows.length >= 125) {
      page = { body: '', rows: [], offset: i };
      pages.push(page);
    }
    page.body += line;
    page.rows.push(r);
  }
  return pages.map(({ body, rows, offset }, page) => {
    const components = [];
    for (let start = 0; start < rows.length; start += 25) {
      const batch = rows.slice(start, start + 25);
      const select = new StringSelectMenuBuilder()
        .setCustomId(`courier:claim:${page}:${start}`)
        .setPlaceholder(`Pick up a run · ${offset + start + 1}–${offset + start + batch.length}`)
        .addOptions(
          batch.map((r, i) => ({
            value: r.id,
            label: short(`${offset + start + i + 1} · ${plain(r.origin)} → ${plain(r.destination)}`, 100),
            description: short(
              `${fmt(r.net)} net · ${fmt(r.weight)} wt · ${fmt(r.quantity)} × ${plain(r.item)}`,
              100,
            ),
          })),
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select).toJSON());
    }
    const url = base && /^https?:\/\//.test(base) ? base + '/dashboard/courier' : undefined;
    return {
      embeds: [
        {
          title: `⚓  Courier  ·  ${runs.length} open`,
          url,
          color: 0xd6a84c,
          description:
            (body || 'No open runs. Post an in-game request in the Courier tab.\n\n') +
            (url ? '[Open Courier](' + url + ') · ' : '') +
            'Reserve here, accept in game, then mark the run complete in Courier.',
          footer: {
            text: `BOM & Alliance   •   Five active runs per player   •   Board ${page + 1}/${pages.length}`,
          },
        },
      ],
      components,
      allowedMentions: { parse: [] as never[] },
    };
  });
}

export async function pickUp(
  interaction: StringSelectMenuInteraction,
  api: (path: string, uid: string, init: RequestInit) => Promise<any>,
  base: string,
) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const id = interaction.values[0];
  if (interaction.channelId !== channelId || !/^[a-f0-9-]{36}$/i.test(id ?? ''))
    return interaction.editReply('Use the current Courier board.');
  let r;
  try {
    r = await api('/courier/' + id + '/claim', interaction.user.id, { method: 'POST' });
  } catch (e: any) {
    return interaction.editReply(
      e.body?.message ??
        (e.status === 403 ? 'BOM or alliance membership required.' : 'Check My runs before trying again.'),
    );
  }
  return interaction.editReply({
    content: `**Reserved · ${safe(r.origin)} → ${safe(r.destination)}**\n${fmt(r.quantity)} × ${safe(r.item)} · ${fmt(r.net)} net\nAccept the contract in game. Track and complete it in Courier.${base ? '\n' + base + '/dashboard/courier' : ''}`,
    allowedMentions: { parse: [] },
  });
}

type DmSender = (
  user: import('discord.js').User,
  payload: import('discord.js').MessageCreateOptions,
) => Promise<unknown>;
export async function deliverCourierDMs(
  client: Client,
  pool: Pool,
  guild: string,
  base: string,
  sendDm: DmSender,
) {
  // Lease one job at a time. A crashed controller leaves the job retryable.
  for (let i = 0; i < 10; i++) {
    const r = (
      await pool.query(
        `UPDATE courier_runs SET dm_due=now()+interval '5 minutes',dm_attempts=dm_attempts+1
   WHERE id=(SELECT id FROM courier_runs WHERE guild_id=$1 AND dm_due<=now() AND dm_sent IS NULL
    ORDER BY dm_due LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
        [guild],
      )
    ).rows[0];
    if (!r) break;
    try {
      const user = await client.users.fetch(r.poster_id);
      await sendDm(user, {
        content: `**Courier completed · ${safe(r.origin)} → ${safe(r.destination)}**\n${safe(r.carrier_name)} marked your run complete.\n${fmt(r.quantity)} × ${safe(r.item)} · ${fmt(r.weight)} weight · ${fmt(r.net)} net${base ? '\n' + base + '/dashboard/courier' : ''}`,
        allowedMentions: { parse: [] },
        nonce: r.id.replaceAll('-', '').slice(0, 24),
        enforceNonce: true,
      });
    } catch (e: any) {
      const stop =
        e.message === 'suppressed_by_dm_mute' || r.dm_attempts >= 6 || e.code === 50007 || e.code === 10013;
      await pool.query('UPDATE courier_runs SET dm_due=$2 WHERE id=$1 AND dm_sent IS NULL', [
        r.id,
        stop ? null : new Date(Date.now() + 30000 * 2 ** r.dm_attempts),
      ]);
      console.warn('[courier] DM delivery', r.id, e.code, stop ? 'failed' : 'retrying');
      continue;
    }
    await pool.query('UPDATE courier_runs SET dm_sent=now(),dm_due=NULL WHERE id=$1', [r.id]);
  }
}

export async function syncCourierBoard(client: Client, pool: Pool, guild: string, base: string, verify = false) {
  const conn = await pool.connect();
  const lock = 'courier:' + guild;
  let locked = false;
  try {
    locked = (await conn.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [lock])).rows[0].ok;
    if (!locked) return;
    const runs = (
      await conn.query(
        'SELECT * FROM courier_runs WHERE guild_id=$1 AND carrier_id IS NULL AND cancelled_at IS NULL ORDER BY created_at,id',
        [guild],
      )
    ).rows;
    const pages = courierMessages(runs, base);
    const prior = (
      await conn.query('SELECT * FROM courier_messages WHERE guild_id=$1 AND channel_id=$2', [guild, channelId])
    ).rows;
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isSendable() || !('guildId' in channel) || channel.guildId !== guild)
      throw Error('Courier channel unavailable');
    for (const [index, payload] of pages.entries()) {
      const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      const old = prior.find((p) => p.page === index);
      if (old?.digest === digest && !verify) continue;
      let id = old?.message_id;
      if (id) {
        try {
          if (old.digest === digest) {
            await channel.messages.fetch({ message: id, force: true, cache: false });
            continue;
          }
          await channel.messages.edit(id, payload);
        } catch (e: any) {
          if (e.code !== 10008) throw e;
          id = null;
        }
      }
      if (!id) id = (await channel.send(payload)).id;
      await conn.query(
        `INSERT INTO courier_messages (guild_id,channel_id,page,message_id,digest) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (guild_id,channel_id,page) DO UPDATE SET message_id=excluded.message_id,digest=excluded.digest`,
        [guild, channelId, index, id, digest],
      );
    }
    for (const old of prior.filter((p) => p.page >= pages.length)) {
      try {
        await channel.messages.delete(old.message_id);
      } catch (e: any) {
        if (e.code !== 10008) throw e;
      }
      await conn.query('DELETE FROM courier_messages WHERE guild_id=$1 AND channel_id=$2 AND page=$3', [
        guild,
        channelId,
        old.page,
      ]);
    }
  } finally {
    try {
      if (locked) await conn.query('SELECT pg_advisory_unlock(hashtext($1))', [lock]);
    } catch (e) {
      conn.release(true);
      throw e;
    }
    conn.release();
  }
}

export function startCourier(client: Client, pool: Pool, guild: string, base: string, sendDm: DmSender) {
  let busy = false,
    checked = 0;
  const tick = async () => {
    if (!client.isReady() || busy) return;
    busy = true;
    try {
      const verify = Date.now() - checked > 300000;
      await Promise.all([
        deliverCourierDMs(client, pool, guild, base, sendDm).catch((e) =>
          console.warn('[courier] notifications', e),
        ),
        syncCourierBoard(client, pool, guild, base, verify)
          .then(() => {
            if (verify) checked = Date.now();
          })
          .catch((e) => console.warn('[courier] board', e)),
      ]);
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(() => void tick(), 5000).unref();
}
