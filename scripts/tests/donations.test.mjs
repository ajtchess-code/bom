// PayPal payments become donations only after the owner accepts them.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
process.env.DISCORD_BOT_TOKEN ??= 'test'; process.env.INTERNAL_API_TOKEN ??= 'x'.repeat(40); process.env.DISCORD_GUILD_ID ??= '1';
const { incoming } = await import('../../apps/api/dist/donations.js');
const { inviteCode } = await import('../../apps/api/dist/allianceProfile.js');
const { donationCard } = await import('../../apps/controller/dist/donations.js');
const pay = (o = {}, payer = { payer_name: { given_name: 'Mary', surname: 'Jones' } }) => ({ transaction_info: { transaction_id: 'T1', transaction_event_code: 'T0000', transaction_status: 'S', transaction_amount: { value: '20.00', currency_code: 'USD' }, transaction_initiation_date: '2026-12-20T10:00:00+0000', ...o }, payer_info: payer });
test('only completed payments that came in are read', () => {
  assert.deepEqual(incoming([pay()]).map((p) => [p.id, p.name, p.amount, p.currency]), [['T1', 'Mary Jones', 20, 'USD']]);
  assert.deepEqual(incoming([pay({ transaction_amount: { value: '-19.00', currency_code: 'USD' } }), pay({ transaction_status: 'P' }), pay({ transaction_event_code: 'T0400' }), pay({ transaction_event_code: 'T1107' }), {}]), []);
  assert.equal(incoming([pay({}, {})])[0].name, 'Unknown');
});
test('the DM asks while the payment waits, and then shows the decision', () => {
  const d = { id: '00000000-0000-4000-8000-000000000000', donor_name: 'Mary *Jones*', shown_name: null, amount: 20, currency: 'USD', note: 'for\n@everyone', donated_at: '2026-12-20', status: 'PENDING' };
  const ask = JSON.stringify(donationCard(d, 'https://x.test'));
  for (const a of ['yes', 'hide', 'name', 'no']) assert.ok(ask.includes(`donate:${a}:${d.id}`));
  assert.match(ask, /Mary J\./); assert.doesNotMatch(ask, /@everyone|US dollars/);
  assert.match(JSON.stringify(donationCard({ ...d, currency: 'EUR' }, '')), /not in US dollars/);
  assert.doesNotMatch(JSON.stringify(donationCard({ ...d, status: 'IGNORED' }, '')), /custom_id/);
});
test('invites are recognized in every usual form', () => {
  for (const t of ['https://discord.gg/abc-1', 'discord.gg/abc-1', 'https://discord.com/invite/abc-1/', ' https://www.discord.gg/abc-1?event=1 ']) assert.equal(inviteCode(t), 'abc-1');
  for (const t of ['https://evil.test/discord.gg/abc', 'discord.gg/', 'abc', 'https://discord.com/channels/1/2']) assert.equal(inviteCode(t), null);
});

test('only admins can set exact hosting days and clearing restores donation coverage',async()=>{
  const {PGlite}=await import('@electric-sql/pglite'),{default:Fastify}=await import('fastify');
  const {readFile}=await import('node:fs/promises'),{stripTypeScriptTypes}=await import('node:module');
  const {z}=await import('zod'),shared=await import('../../packages/shared/dist/index.js');
  const pg=new PGlite(),app=Fastify();
  const read=path=>readFile(new URL('../../'+path,import.meta.url),'utf8');
  const db={query:(s,a)=>pg.query(s,a)},many=async(s,a)=>(await pg.query(s,a)).rows;
  const load=async(path,deps,names)=>{
    const src=stripTypeScriptTypes(await read(path)).replace(/^import .*;\n/gm,'').replace(/export /g,'');
    return Function(...Object.keys(deps),src+';return {'+names+'};')(...Object.values(deps));
  };
  try{
    await pg.exec(await read('packages/db/migrations/196_alliance_profiles_donations.sql'));
    await pg.exec(await read('packages/db/migrations/198_hosting_countdown.sql'));
    const hosting=await load('packages/db/src/hosting.ts',{db,oneOrNone:async(s,a)=>(await many(s,a))[0]},'hostingRow,settleHosting');
    const {centralDate,hostingState,nextMonth}=shared;
    const {registerDonations}=await load('apps/api/src/donations.ts',{...hosting,z,db,many,centralDate,hostingState,nextMonth},'registerDonations');
    let admin=false;
    registerDonations(app,{guildId:'g',userId:()=>'me',requireAdmin:async(_,reply)=>{if(admin)return true;reply.code(403).send({});return false;}});
    await pg.exec("INSERT INTO donations(id,guild_id,source,donor_name,amount,currency,donated_at,status) VALUES(gen_random_uuid(),'g','MANUAL','Donor',38,'USD',now(),'COUNTED')");
    const put=days=>app.inject({method:'PUT',url:'/v1/donations/hosting-days',payload:{days}});
    assert.equal((await put(3)).statusCode,403);
    admin=true;
    for(const invalid of [-1,0.5,36501,'3'])assert.equal((await put(invalid)).statusCode,400);
    const initial=(await app.inject('/v1/donations')).json().state;
    for(const days of [3,0,123]){
      const result=await put(days);
      assert.equal(result.statusCode,200,result.body);
      const {state}=result.json();
      assert.equal(state.days,days);
      assert.equal(state.manual,true);
      assert.equal(state.balance,38);
      assert.equal(state.paidUntil,initial.paidUntil);
    }
    assert.deepEqual((await put(null)).json().state,initial);
    assert.equal((await many('SELECT * FROM hosting_payments')).length,0);
  } finally {await app.close();await pg.close();}
});
