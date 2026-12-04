// Starts the server on a spare port and checks the data gateway + protections end to end.
// Usage: node scripts/smoke-test.mjs   (needs network access to ESPN / TheSportsDB)
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const B = `http://localhost:${PORT}`;
const DATA = join(tmpdir(), `jm-test-${PORT}.json`);
const srv = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], { env: { ...process.env, PORT: String(PORT), ANTHROPIC_API_KEY: '', JM_DATA_FILE: DATA, KV_REST_API_URL: '', UPSTASH_REDIS_REST_URL: '', VERCEL: '' } /* tests never call a paid model or a real database */, stdio: 'pipe' });
await new Promise(r => srv.stdout.once('data', r));

let fails = 0;
const t = async (name, fn) => { try { await fn(); console.log('PASS', name); } catch (e) { fails++; console.log('FAIL', name, '-', e.message); } };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}: expected ${b}, got ${a}`); };
const get = (p, o = {}) => fetch(B + p, o);

await t('page served with strict CSP', async () => {
  const r = await get('/');
  eq(r.status, 200, 'status');
  const csp = r.headers.get('content-security-policy') || '';
  if (!/script-src 'sha256-/.test(csp) || /unsafe-inline'[^;]*;/.test(csp.split('script-src')[1].split(';')[0])) throw new Error('script-src not hash-only');
  for (const h of ['strict-transport-security', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy']) if (!r.headers.get(h)) throw new Error('missing ' + h);
});
await t('scoreboard (football) via gateway', async () => { const r = await get('/api/scoreboard?sport=soccer&league=eng.1'); eq(r.status, 200, 'status'); const j = await r.json(); if (!j.leagues) throw new Error('no leagues'); });
await t('second call is cached', async () => { const r = await get('/api/scoreboard?sport=soccer&league=eng.1'); eq(r.headers.get('x-cache'), 'HIT', 'x-cache'); });
await t('standings (NBA)', async () => { const r = await get('/api/standings?sport=basketball&league=nba'); eq(r.status, 200, 'status'); });
await t('roster with coach (NHL)', async () => { const j = await (await get('/api/roster?sport=hockey&league=nhl&id=1')).json(); if (!j.athletes || !j.coach) throw new Error('missing athletes/coach'); });
await t('tennis rankings', async () => { const j = await (await get('/api/rankings?sport=tennis&league=wta')).json(); if (!j.rankings) throw new Error('no rankings'); });
await t('volleyball teams (TheSportsDB)', async () => { const r = await get('/api/tsdbteams?sport=volleyball&league=tsdb-4544'); if (r.status !== 200 && r.status !== 503) throw new Error('status ' + r.status); });
await t('league leaders (2026-27 stats)', async () => { const j = await (await get('/api/leaders?sport=soccer&league=eng.1')).json(); if (!j.stats) throw new Error('no stats'); });
await t('NBA transactions', async () => { const j = await (await get('/api/transactions?sport=basketball&league=nba')).json(); if (!j.transactions) throw new Error('no transactions'); });
await t('Wikipedia photo lookup', async () => { const r = await get('/api/wikisum?title=Erling%20Haaland'); eq(r.status, 200, 'status'); });
await t('rejects unsafe Wikipedia titles', async () => { eq((await get('/api/wikisum?title=%3Cscript%3E')).status, 400, 'markup'); eq((await get('/api/wikisum?title=a%2F..%2Fb')).status, 400, 'path'); });
await t('page has language, head metadata and favicon', async () => { const h = await (await get('/')).text(); if (!h.startsWith('<!doctype html><html lang="en"><head>')) throw new Error('bad document start'); const head = h.slice(0, h.indexOf('</head>')); for (const x of ['<title>', 'name="description"', 'rel="icon"', 'og:title']) if (!head.includes(x)) throw new Error('head missing ' + x); });
await t('frames limited to the privacy-friendly YouTube host', async () => { const csp = (await get('/')).headers.get('content-security-policy'); for (const x of ['frame-src https://www.youtube-nocookie.com;', "frame-ancestors 'none'"]) if (!csp.includes(x)) throw new Error('missing ' + x); });
const FINISHED = { header: { competitions: [{ status: { type: { state: 'post' } }, competitors: [{ homeAway: 'home', score: '1', team: { displayName: 'A' } }] }] } };
await t('AI route is off without a server key', async () => eq((await get('/api/aireport?sport=soccer&league=eng.1&id=401879225')).status, 501, 'status'));
await t('AI route validates its parameters', async () => { eq((await get('/api/aireport?sport=basketball&league=nba&id=1')).status, 400, 'sport'); eq((await get('/api/aireport?sport=soccer&league=eng.1&id=abc')).status, 400, 'id'); eq((await get('/api/aireport?sport=soccer&league=eng.1&id=1&prompt=hi')).status, 400, 'extra param'); });
await t('AI request shape, caching and refusal handling (fake model)', async () => {
  const { aiReport } = await import('../lib/ai.mjs'); const sent = [];
  const fake = reply => async (url, init) => { sent.push({ url, init }); return new Response(JSON.stringify(reply), { status: 200 }); };
  const env = { ANTHROPIC_API_KEY: 'test-key' };
  const ok = await aiReport('k1', async () => FINISHED, { env, fetchImpl: fake({ stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: 'Report' }] }) });
  eq(ok.status, 200, 'status'); eq(ok.body.text, 'Report', 'text');
  const body = JSON.parse(sent[0].init.body); eq(body.model, 'claude-opus-5-5', 'model'); eq(sent[0].init.headers['x-api-key'], 'test-key', 'key header');
  await aiReport('k1', async () => FINISHED, { env, fetchImpl: fake({}) }); eq(sent.length, 1, 'second call served from cache');
  eq((await aiReport('k2', async () => FINISHED, { env, fetchImpl: fake({ stop_reason: 'refusal', content: [] }) })).status, 502, 'refusal');
  eq((await aiReport('k3', async () => ({ header: {} }), { env, fetchImpl: fake({}) })).status, 409, 'unfinished match');
});
await t('video playback limited to local files', async () => { const csp = (await get('/')).headers.get('content-security-policy'); if (!csp.includes("media-src 'self' blob:;")) throw new Error('unexpected media-src'); });
await t('rejects unknown league', async () => eq((await get('/api/scoreboard?sport=soccer&league=evil.com')).status, 400, 'status'));
await t('rejects non-numeric id', async () => eq((await get('/api/roster?sport=hockey&league=nhl&id=1%2F..%2F..')).status, 400, 'status'));
await t('rejects unknown route', async () => eq((await get('/api/http%3A%2F%2Fexample.com')).status, 400, 'status'));
await t('rejects unexpected params', async () => eq((await get('/api/scoreboard?sport=soccer&league=eng.1&url=http://x')).status, 400, 'status'));
await t('rejects cross-site browser requests', async () => eq((await get('/api/scoreboard?sport=soccer&league=eng.1', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403, 'status'));
await t('rejects foreign Origin', async () => eq((await get('/api/scoreboard?sport=soccer&league=eng.1', { headers: { origin: 'https://evil.example' } })).status, 403, 'status'));
await t('rejects POST', async () => eq((await get('/api/scoreboard?sport=soccer&league=eng.1', { method: 'POST' })).status, 405, 'status'));
await t('no path traversal', async () => { const r = await get('/..%2f..%2fserver.mjs'); eq(r.status, 404, 'status'); });
await t('no dotfiles / source files', async () => { eq((await get('/.env')).status, 404, '.env'); eq((await get('/server.mjs')).status, 404, 'server.mjs'); });
/* accounts: throwaway users in a temporary data file */
const secret = () => 'T-' + randomBytes(9).toString('base64url');
const acc = async (route, body, cookie, origin = B) => { const r = await get('/api/acc-' + route, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json', origin } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); const set = r.headers.getSetCookie()[0] || ''; return { s: r.status, j: await r.json(), c: set.split(';')[0], set }; };
const pw = { a: secret(), b: secret(), n: secret() }; let A, S;
await t('accounts: register sets a protected session cookie', async () => {
  A = await acc('register', { username: 'smoke_player', name: 'Smoke Player', role: 'player', birth: '2000-01-01', password: pw.a, consent: true });
  S = await acc('register', { username: 'smoke_scout', name: 'Smoke Scout', role: 'scout', birth: '1990-01-01', password: pw.b, consent: true });
  eq(A.s, 201, 'player'); eq(S.s, 201, 'scout');
  for (const x of ['__Host-', 'HttpOnly', 'Secure', 'SameSite=Strict']) if (!A.set.includes(x)) throw new Error('cookie missing ' + x);
});
await t('accounts: weak passwords, duplicates, minors as scouts refused', async () => {
  eq((await acc('register', { username: 'smoke_weak', name: 'W W', role: 'player', birth: '2000-01-01', password: 'short', consent: true })).s, 400, 'weak');
  eq((await acc('register', { username: 'SMOKE_PLAYER', name: 'W W', role: 'player', birth: '2000-01-01', password: secret(), consent: true })).s, 409, 'duplicate');
  eq((await acc('register', { username: 'smoke_kid', name: 'K K', role: 'scout', birth: new Date(Date.now() - 17 * 365.25 * 864e5).toISOString().slice(0, 10), password: secret(), consent: true })).s, 400, 'minor scout');
});
await t('accounts: wrong password, no session and cross-site writes refused', async () => {
  eq((await acc('login', { username: 'smoke_player', password: secret() })).s, 401, 'password');
  eq((await acc('sync')).s, 401, 'anonymous');
  eq((await acc('logout', {}, A.c, 'https://evil.example')).s, 403, 'cross-site');
});
await t('accounts: private sync detects stale writes', async () => {
  eq((await acc('sync', { rev: 0, data: { v: 1 } }, A.c)).s, 200, 'first');
  eq((await acc('sync', { rev: 0, data: { v: 2 } }, A.c)).s, 409, 'stale');
  eq((await acc('sync', null, S.c)).j.data, null, 'other account sees nothing');
});
await t('accounts: publish, offer, reply and block between two users', async () => {
  eq((await acc('publish', { profile: { pos: 'Winger', photo: 'javascript:alert(1)', links: [{ url: 'http://x.test' }] } }, A.c)).s, 200, 'publish');
  const p = (await acc('directory', null, S.c)).j.profiles.find(x => x.id === A.j.user.id); if (!p || p.photo || p.links.length || 'birth' in p) throw new Error('profile not sanitised');
  const o = await acc('offer', { to: A.j.user.id, club: 'Smoke FC', role: 'Winger' }, S.c); eq(o.s, 201, 'offer');
  eq((await acc('offerstatus', { id: o.j.offer.id, status: 'Accepted' }, S.c)).s, 403, 'sender cannot accept');
  eq((await acc('offerstatus', { id: o.j.offer.id, status: 'Accepted' }, A.c)).s, 200, 'recipient accepts');
  eq((await acc('message', { to: S.j.user.id, text: 'hi' }, A.c)).s, 201, 'reply');
  eq((await acc('block', { user: S.j.user.id }, A.c)).s, 200, 'block');
  eq((await acc('message', { to: A.j.user.id, text: 'again' }, S.c)).s, 403, 'blocked');
});
await t('accounts: recovery ends old sessions, secrets are never stored in clear', async () => {
  eq((await acc('recover', { username: 'smoke_player', code: A.j.recoveryCode, password: pw.n })).s, 200, 'recover');
  eq((await acc('me', null, A.c)).s, 401, 'old session');
  const disk = readFileSync(DATA, 'utf8'); for (const x of [pw.a, pw.b, pw.n, A.j.recoveryCode, S.c.split('=')[1]]) if (disk.includes(x)) throw new Error('a secret is stored in clear text');
});
await t('accounts: delete removes the account', async () => {
  const l = await acc('login', { username: 'smoke_player', password: pw.n }); eq((await acc('delete', { password: pw.n }, l.c)).s, 200, 'delete');
  eq((await acc('login', { username: 'smoke_player', password: pw.n })).s, 401, 'gone');
});
await t('wall: works through the server and refuses cross-site writes', async () => {
  eq((await acc('wall')).s, 401, 'anonymous');
  eq((await acc('wallpost', { text: 'x' }, S.c, 'https://evil.example')).s, 403, 'cross-site');
  const made = await acc('wallpost', { text: 'Through the server #smoke' }, S.c); eq(made.s, 201, 'post');
  eq((await acc('wall', null, S.c)).j.posts[0].id, made.j.post.id, 'feed');
  eq((await acc('walldelete', { id: made.j.post.id }, S.c)).s, 200, 'delete');
  eq((await acc('wall', null, S.c)).j.posts.length, 0, 'empty again');
});
/* member profiles: called in-process with a memory database, so each call can use its own address */
const { handleAccounts } = await import('../lib/accounts.mjs');
const { localStore } = await import('../lib/kv.mjs');
const mem = localStore(null); let calls = 0;
const api = async (route, { body, cookie, query = '' } = {}) => {
  const url = new URL(`http://t.test/api/acc-${route}${query}`);
  const r = await handleAccounts(new Request(url, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json', origin: 'http://t.test' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }), url, { route: 'acc-' + route, ip: 'ip' + calls++, store: mem });
  return { s: r.status, j: await r.json(), c: (r.headers.getSetCookie()[0] || '').split(';')[0] };
};
const join18 = async (username, role = 'player', birth = '2000-01-01') => { const password = secret(); const r = await api('register', { body: { username, name: username.replace('_', ' '), role, birth, password, consent: true } }); eq(r.s, 201, 'register ' + username); return { cookie: r.c, id: r.j.user.id, password }; };
const view = (who, name) => api('profile', { cookie: who.cookie, query: name ? '?u=' + name : '' });
const saveAs = (who, body) => api('saveprofile', { cookie: who.cookie, body: { name: 'Pat Player', ...body } });
const PHOTO = 'data:image/jpeg;base64,' + 'A'.repeat(200);
let P, Q, K;
await t('profiles: private until the member turns it on', async () => {
  P = await join18('pat_player'); Q = await join18('quinn_scout', 'scout', '1990-01-01'); K = await join18('kim_junior', 'player', new Date(Date.now() - 17 * 365.25 * 864e5).toISOString().slice(0, 10));
  const own = await view(P); eq(own.s, 200, 'own'); eq(own.j.self, true, 'self'); eq(own.j.settings.visible, false, 'default hidden');
  const hidden = await view(Q, 'pat_player'), unknown = await view(Q, 'nobody_here'); eq(hidden.s, 404, 'hidden'); eq(unknown.s, 404, 'unknown'); eq(hidden.j.error, unknown.j.error, 'same answer');
  eq((await api('profile', { query: '?u=pat_player' })).s, 401, 'anonymous');
});
await t('profiles: saved fields are validated and only shared ones are shown', async () => {
  eq((await saveAs(P, { photo: 'javascript:alert(1)' })).s, 400, 'bad photo');
  eq((await saveAs(P, { photo: 'data:image/jpeg;base64,' + 'A'.repeat(50000) })).s, 400, 'big photo');
  eq((await saveAs(P, { photo: PHOTO, bio: 'Left winger', city: 'Almaty', country: 'Kazakhstan', sport: 'soccer', team: 'Arsenal', visible: true })).s, 200, 'save');
  const r = await view(Q, 'PAT_PLAYER'); eq(r.s, 200, 'visible'); eq(r.j.profile.bio, 'Left winger', 'bio'); eq(r.j.profile.photo, PHOTO, 'photo'); eq(r.j.profile.activity, null, 'activity off');
  if (/birth|pass|recovery|settings/.test(JSON.stringify(r.j))) throw new Error('private fields exposed');
  eq((await api('members', { cookie: Q.cookie, query: '?q=almaty' })).j.members.map(m => m.username).join(), 'pat_player', 'search');
  eq((await api('members', { cookie: Q.cookie, query: '?q=zzz' })).j.members.length, 0, 'no match');
});
await t('profiles: diary activity is opt-in and never includes review text or health', async () => {
  eq((await api('sync', { cookie: P.cookie, body: { rev: 0, data: { diary: [{ title: 'A v B', sport: 'soccer', rating: 4.5, date: '2026-11-30', review: 'SECRETREVIEW' }], sd: { subs: { teams: ['Arsenal'] }, pts: 6 }, db: { injuries: [{ note: 'SECRETKNEE' }] } } } })).s, 200, 'sync');
  eq((await view(P)).j.profile.activity.matches, 1, 'owner preview');
  eq((await saveAs(P, { visible: true, activity: true })).s, 200, 'share');
  const r = await view(Q, 'pat_player'); const a = r.j.profile.activity; eq(a.matches, 1, 'count'); eq(a.average, 4.5, 'average'); eq(a.recent[0].title, 'A v B', 'recent'); eq(a.teams[0], 'Arsenal', 'team'); eq(a.points, 6, 'points');
  eq(r.j.profile.photo, PHOTO, 'photo kept when not resent');
  if (/SECRET/.test(JSON.stringify(r.j))) throw new Error('private text exposed');
});
await t('profiles: follow, opt-in messages and blocking', async () => {
  eq((await api('message', { cookie: Q.cookie, body: { to: P.id, text: 'hello' } })).s, 403, 'messages off');
  eq((await api('follow', { cookie: Q.cookie, body: { user: P.id } })).s, 200, 'follow');
  const r = await view(Q, 'pat_player'); eq(r.j.profile.followers, 1, 'followers'); eq(r.j.profile.isFollowing, true, 'following'); eq(r.j.profile.canMessage, false, 'no message button');
  eq((await view(P)).j.followers[0].username, 'quinn_scout', 'follower list');
  eq((await saveAs(P, { visible: true, messages: true })).s, 200, 'allow messages');
  eq((await api('message', { cookie: Q.cookie, body: { to: P.id, text: 'hello' } })).s, 201, 'message');
  eq((await api('block', { cookie: P.cookie, body: { user: Q.id } })).s, 200, 'block');
  eq((await view(Q, 'pat_player')).s, 404, 'blocked view'); eq((await view(P)).j.profile.followers, 0, 'follow removed');
  eq((await api('follow', { cookie: Q.cookie, body: { user: P.id } })).s, 404, 'cannot refollow');
});
await t('profiles: accounts under 18 stay private', async () => {
  eq((await saveAs(K, { visible: true })).s, 403, 'cannot publish'); eq((await saveAs(K, { bio: 'mine' })).s, 200, 'can edit own');
  eq((await view(K, 'pat_player')).s, 403, 'cannot browse'); eq((await api('members', { cookie: K.cookie })).s, 403, 'no directory');
  eq((await view(Q, 'kim_junior')).s, 404, 'not visible'); eq((await api('follow', { cookie: Q.cookie, body: { user: K.id } })).s, 404, 'cannot follow');
});
await t('profiles: deleting an account removes its page and follows', async () => {
  const R = await join18('rene_coach', 'coach', '1985-05-05');
  eq((await api('follow', { cookie: R.cookie, body: { user: P.id } })).s, 200, 'follow');
  eq((await api('delete', { cookie: R.cookie, body: { password: R.password } })).s, 200, 'delete');
  eq((await view(P)).j.profile.followers, 0, 'follower gone');
  eq((await saveAs(P, { visible: false })).s, 200, 'hide'); eq((await view(Q, 'pat_player')).s, 404, 'hidden again');
});
/* news wall: its own members, same in-process memory database */
const { WALL_LIMITS } = await import('../lib/wall.mjs');
const wget = (who, query = '', route = 'wall') => api(route, { cookie: who && who.cookie, query });
const wdo = (who, route, body) => api(route, { cookie: who && who.cookie, body });
const post = async (who, body) => { const r = await wdo(who, 'wallpost', body); eq(r.s, 201, 'post ' + (r.j.error || '')); return r.j.post; };
const feedIds = async (who, query) => (await wget(who, query)).j.posts.map(p => p.id);
let W, X, Y, first;
await t('wall: needs a session and an age of 18 or over', async () => {
  eq((await wget(null)).s, 401, 'anonymous read'); eq((await wdo(null, 'wallpost', { text: 'x' })).s, 401, 'anonymous write');
  eq((await wget(K)).s, 403, 'minor read'); eq((await wdo(K, 'wallpost', { text: 'x' })).s, 403, 'minor write');
  eq((await wget(K, '', 'wallhead')).s, 403, 'minor head');
});
await t('wall: posts are plain text, validated and length limited', async () => {
  W = await join18('wall_ann'); X = await join18('wall_ben'); Y = await join18('wall_cat');
  const card = url => ({ repost: { card: { kind: 'espn', key: 'e.soccer.eng.1.1', title: 'Headline', url } } });
  for (const [bad, why] of [[{}, 'empty'], [{ text: '   ' }, 'blank'], [{ text: 'a'.repeat(1201) }, 'long'], [{ text: 'hi <img src=x onerror=alert(1)>' }, 'html'], [{ text: '<script>x' }, 'script'], [{ text: 'data:image/png;base64,AAAA' }, 'image data'], [{ text: 5 }, 'type'], [{ text: 'x', image: 'a.png' }, 'extra field'],
    [{ text: 'q', poll: { options: ['one'] } }, 'one option'], [{ text: 'q', poll: { options: ['a', 'b', 'c', 'd', 'e'] } }, 'five options'], [{ text: 'q', poll: { options: ['a', 'A'] } }, 'same options'], [{ poll: { options: ['a', 'b'] } }, 'no question'], [{ text: 'q', poll: { options: ['a', '<b>b</b>'] } }, 'html option'],
    [{ attach: { type: 'url', ref: 'x', title: 'x' } }, 'attach type'], [{ attach: { type: 'player', ref: 'abc', title: 'x' } }, 'player id'], [{ attach: { type: 'team', ref: '<i>', title: 'x' } }, 'team ref'],
    [card('javascript:alert(1)'), 'script link'], [card('https://evil.example/espn.com'), 'foreign link'], [{ repost: { card: { kind: 'news', key: 'e.x', title: 'x' } } }, 'key kind']]) eq((await wdo(W, 'wallpost', bad)).s, 400, why);
  eq((await wdo(W, 'wallpost', card('https://www.espn.com/soccer/story/_/id/1'))).s, 201, 'espn link');
  first = await post(W, { text: 'Derby <3 tonight #Arsenal #дерби', sport: 'soccer', attach: { type: 'team', ref: 'Arsenal', title: 'Arsenal' }, poll: { options: ['Yes', 'No'] } });
  eq(first.tags.join(), 'arsenal,дерби', 'tags'); eq(first.own, true, 'own');
  const seen = await wget(X); eq(seen.j.posts[0].id, first.id, 'others see it'); eq(seen.j.posts[0].own, false, 'not theirs'); eq(seen.j.authors[W.id].username, 'wall_ann', 'author');
  if (/birth|"pass"|recovery/.test(JSON.stringify(seen.j))) throw new Error('private fields exposed');
});
await t('wall: one reaction and one poll vote per member', async () => {
  await wdo(X, 'wallreact', { id: first.id, kind: 'like' }); await wdo(X, 'wallreact', { id: first.id, kind: 'like' });
  const r = await wdo(X, 'wallreact', { id: first.id, kind: 'fire' }); eq(r.j.total, 1, 'total'); eq(r.j.reactions.fire, 1, 'changed'); eq(r.j.reactions.like, undefined, 'old gone'); eq(r.j.mine, 'fire', 'mine');
  eq((await wdo(X, 'wallreact', { id: first.id, kind: 'poop' })).s, 400, 'unknown reaction');
  eq((await wdo(X, 'wallvote', { id: first.id, option: 2 })).s, 400, 'bad option'); eq((await wdo(X, 'wallvote', { id: first.id, option: '0' })).s, 400, 'string option');
  const v = await wdo(X, 'wallvote', { id: first.id, option: 0 }); eq(v.s, 200, 'vote'); eq(v.j.poll.options[0].n, 1, 'counted');
  eq((await wdo(X, 'wallvote', { id: first.id, option: 1 })).s, 409, 'second vote');
  const both = await Promise.all([wdo(Y, 'wallvote', { id: first.id, option: 1 }), wdo(Y, 'wallvote', { id: first.id, option: 0 })]); eq(both.map(x => x.s).sort().join(), '200,409', 'parallel votes');
  eq((await wget(W)).j.posts[0].poll.total, 2, 'voters');
  eq((await wdo(X, 'wallreact', { id: first.id, kind: '' })).j.total, 0, 'reaction removed');
});
await t('wall: comments, replies and ownership', async () => {
  const a = await wdo(X, 'wallcomment', { id: first.id, text: 'Root' }); eq(a.s, 201, 'comment');
  const b = await wdo(Y, 'wallcomment', { id: first.id, text: 'Reply', parent: a.j.comment.id }); eq(b.j.comment.parent, a.j.comment.id, 'parent');
  const c = await wdo(W, 'wallcomment', { id: first.id, text: 'Deeper', parent: b.j.comment.id }); eq(c.j.comment.parent, a.j.comment.id, 'one level'); eq(c.j.comment.replyTo, Y.id, 'reply to');
  eq((await wdo(X, 'wallcomment', { id: first.id, text: '<a href=x>y</a>' })).s, 400, 'html'); eq((await wdo(X, 'wallcomment', { id: first.id, text: 'a'.repeat(601) })).s, 400, 'long');
  eq((await wdo(Y, 'walleditcomment', { id: first.id, comment: a.j.comment.id, text: 'hijack' })).s, 403, 'edit other');
  eq((await wdo(Y, 'walluncomment', { id: first.id, comment: a.j.comment.id })).s, 403, 'delete other');
  eq((await wdo(X, 'walledit', { id: first.id, text: 'hijack' })).s, 403, 'edit post'); eq((await wdo(X, 'walldelete', { id: first.id })).s, 403, 'delete post');
  eq((await wdo(W, 'walleditcomment', { id: first.id, comment: a.j.comment.id, text: 'owner cannot rewrite' })).s, 403, 'post owner cannot edit');
  eq((await wdo(X, 'walleditcomment', { id: first.id, comment: a.j.comment.id, text: 'Root, edited' })).s, 200, 'own edit');
  eq((await wdo(W, 'walluncomment', { id: first.id, comment: a.j.comment.id })).s, 200, 'post owner removes');
  let one = (await wget(X, '?id=' + first.id)).j; eq(one.comments.length, 3, 'marker kept'); eq(one.comments[0].gone, true, 'marker'); if (/Root/.test(JSON.stringify(one))) throw new Error('removed text still served');
  eq((await wdo(Y, 'walluncomment', { id: first.id, comment: b.j.comment.id })).s, 200, 'own reply'); eq((await wdo(W, 'walluncomment', { id: first.id, comment: c.j.comment.id })).s, 200, 'last reply');
  one = (await wget(X, '?id=' + first.id)).j; eq(one.comments.length, 0, 'marker gone'); eq((await mem.smembers('w:x:' + first.id)).length, 0, 'no leftovers');
  const edited = await wdo(W, 'walledit', { id: first.id, text: 'Edited #newtag' }); eq(edited.j.post.tags.join(), 'newtag', 'retagged'); if (!edited.j.post.edited) throw new Error('not marked edited');
  eq((await feedIds(X, '?tag=newtag'))[0], first.id, 'tag page'); eq((await feedIds(X, '?tag=arsenal')).length, 0, 'old tag'); eq((await wget(X, '?tag=%3Cx')).s, 400, 'bad tag');
});
await t('wall: user walls, following, reposts, paging and the new-post check', async () => {
  const mine = await post(X, { text: 'My take', repost: { id: first.id } }); eq(mine.repost.post.id, first.id, 'embedded');
  const again = await post(Y, { repost: { id: mine.id } }); eq(again.repost.post.id, mine.id, 'a commented repost can be passed on');
  eq((await feedIds(Y, '?by=' + X.id)).join(), mine.id, 'user wall'); eq((await feedIds(Y, '?scope=following')).length, 0, 'follows nobody');
  eq((await saveAs(W, { visible: true, photo: PHOTO })).s, 200, 'profile'); eq((await api('follow', { cookie: Y.cookie, body: { user: W.id } })).s, 200, 'follow');
  const f = await wget(Y, '?scope=following'); if (!f.j.posts.length || f.j.posts.some(p => p.by !== W.id || !p.followed)) throw new Error('following feed'); eq(f.j.authors[W.id].photo, PHOTO, 'visible profile photo');
  const all = await feedIds(Y); eq(all[0], again.id, 'newest first');
  eq((await feedIds(Y, '?before=' + all[0]))[0], all[1], 'next page'); eq((await feedIds(Y, '?ids=' + first.id + ',nonsense')).join(), first.id, 'by id');
  eq((await wget(Y, '?before=1')).s, 400, 'bad cursor');
  eq((await wget(W, '?after=' + all[all.length - 1], 'wallhead')).j.count >= 2, true, 'new from others'); eq((await wget(W, '?after=' + all[0], 'wallhead')).j.count, 0, 'nothing new');
});
await t('wall: blocking hides both sides from each other', async () => {
  const theirs = await post(X, { text: 'Ben only #benonly', poll: { options: ['a', 'b'] } });
  const note = (await wdo(X, 'wallcomment', { id: first.id, text: 'from ben' })).j.comment;
  eq((await api('block', { cookie: W.cookie, body: { user: X.id } })).s, 200, 'block');
  for (const [who, id] of [[W, theirs.id], [X, first.id]]) {
    if ((await feedIds(who)).includes(id)) throw new Error('still in the feed');
    const direct = await wget(who, '?id=' + id), missing = await wget(who, '?id=w_00000000000000000000'); eq(direct.s, 404, 'direct'); eq(direct.j.error, missing.j.error, 'same answer as missing');
    eq((await wdo(who, 'wallreact', { id, kind: 'like' })).s, 404, 'react'); eq((await wdo(who, 'wallcomment', { id, text: 'x' })).s, 404, 'comment'); eq((await wdo(who, 'wallpost', { repost: { id } })).s, 404, 'repost');
  }
  eq((await wdo(W, 'wallvote', { id: theirs.id, option: 0 })).s, 404, 'vote'); eq((await feedIds(W, '?tag=benonly')).length, 0, 'tag page'); eq((await wget(W, '?by=' + X.id)).s, 404, 'wall page');
  eq((await wget(W, '?id=' + first.id)).j.comments.length, 0, 'comment hidden');
  eq((await wdo(W, 'wallcomment', { id: first.id, text: 'x', parent: note.id })).s, 404, 'cannot reply to blocked');
  const share = (await wget(Y)).j.posts.find(p => p.repost && p.repost.post && p.repost.post.id === first.id); if (!share) throw new Error('third party still sees the repost');
  eq((await wget(W, '?id=' + share.id)).s, 404, 'blocked author of the repost');
});
await t('wall: reports are stored for the project team', async () => {
  eq((await wdo(Y, 'wallreport', { id: first.id, reason: 'x' })).s, 400, 'reason'); eq((await wdo(W, 'wallreport', { id: first.id, reason: 'my own post' })).s, 400, 'own');
  eq((await wdo(Y, 'wallreport', { id: first.id, reason: 'Spam in this post' })).s, 201, 'report');
  const last = JSON.parse((await mem.list('reports')).at(-1)); eq(last.post, first.id, 'post'); eq(last.about, W.id, 'about'); eq(last.by, Y.id, 'by');
});
await t('wall: deleting a post removes everything under it', async () => {
  const p = await post(Y, { text: 'Short lived #gone', poll: { options: ['a', 'b'] } });
  await wdo(W, 'wallreact', { id: p.id, kind: 'clap' }); await wdo(W, 'wallvote', { id: p.id, option: 1 });
  const c = (await wdo(W, 'wallcomment', { id: p.id, text: 'note' })).j.comment;
  const share = await post(W, { text: 'see', repost: { id: p.id } });
  eq((await wdo(Y, 'walldelete', { id: p.id })).s, 200, 'delete');
  for (const k of ['w:p:' + p.id, 'w:cm:' + c.id, 'w:vl:' + p.id + ':' + W.id]) eq(await mem.get(k), null, k);
  for (const k of ['w:r:' + p.id, 'w:c:' + p.id, 'w:v:' + p.id, 'w:tag:gone']) eq((await mem.smembers(k)).length, 0, k);
  if ((await mem.list('w:feed')).includes(p.id) || (await mem.smembers('w:ur:' + W.id)).includes(p.id) || (await mem.smembers('w:uv:' + W.id)).includes(p.id) || (await mem.smembers('w:uc:' + W.id)).some(x => x.startsWith(p.id))) throw new Error('index entry left behind');
  eq((await wget(W, '?id=' + share.id)).j.posts[0].repost.gone, true, 'repost shows it is gone');
});
await t('wall: deleting an account removes its posts, comments, reactions and votes', async () => {
  const Z = await join18('wall_zed');
  const own = await post(Z, { text: 'Zed was here #zedtag' });
  const p = await post(Y, { text: 'Poll for all', poll: { options: ['a', 'b'] } });
  await wdo(Z, 'wallreact', { id: p.id, kind: 'like' }); await wdo(Z, 'wallvote', { id: p.id, option: 0 });
  const root = (await wdo(Z, 'wallcomment', { id: p.id, text: 'ZEDSECRET root' })).j.comment;
  await wdo(Y, 'wallcomment', { id: p.id, text: 'kept reply', parent: root.id });
  await wdo(Z, 'wallcomment', { id: p.id, text: 'ZEDSECRET alone' });
  await wdo(Y, 'wallcomment', { id: own.id, text: 'on zed' });
  eq((await api('delete', { cookie: Z.cookie, body: { password: Z.password } })).s, 200, 'delete');
  const r = (await wget(Y, '?id=' + p.id)).j; eq(r.posts[0].total, 0, 'reaction'); eq(r.posts[0].poll.total, 0, 'vote'); eq(r.comments.length, 2, 'marker and reply'); eq(r.comments[1].text, 'kept reply', 'reply kept');
  if (JSON.stringify(r).includes('ZEDSECRET') || JSON.stringify(r).includes(Z.id)) throw new Error('deleted member still referenced');
  eq((await wget(Y, '?id=' + own.id)).s, 404, 'post gone'); eq((await feedIds(Y, '?tag=zedtag')).length, 0, 'tag'); eq((await mem.smembers('w:uc:' + Y.id)).filter(x => x.startsWith(own.id)).length, 0, 'other index cleaned');
  for (const k of ['w:up:', 'w:uc:', 'w:ur:', 'w:uv:']) eq((await mem.smembers(k + Z.id)).length, 0, k);
});
await t('wall: storage is bounded and posting is rate limited', async () => {
  const R = await join18('wall_rate'), saved = { ...WALL_LIMITS };
  try {
    Object.assign(WALL_LIMITS, { posts: 3, comments: 2, perUser: 2 });
    const a = await post(R, { text: 'one' }); await post(R, { text: 'two' });
    eq((await wdo(R, 'wallpost', { text: 'three' })).s, 409, 'per member');
    eq((await wdo(R, 'wallcomment', { id: a.id, text: '1' })).s, 201, 'c1'); eq((await wdo(R, 'wallcomment', { id: a.id, text: '2' })).s, 201, 'c2'); eq((await wdo(R, 'wallcomment', { id: a.id, text: '3' })).s, 409, 'full');
    WALL_LIMITS.perUser = 100; await post(R, { text: 'three' }); await post(R, { text: 'four' });
    eq((await mem.list('w:feed')).length, 3, 'whole wall'); eq(await mem.get('w:p:' + a.id), null, 'oldest wiped'); eq((await mem.smembers('w:c:' + a.id)).length, 0, 'with its comments');
    WALL_LIMITS.posts = 500; let last = 0; for (let i = 0; i < 8; i++) last = (await wdo(R, 'wallpost', { text: 'flood ' + i })).s; eq(last, 429, 'rate limit');
  } finally { Object.assign(WALL_LIMITS, saved); }
});
await t('wall: simultaneous posts into a full wall leave nothing unreachable', async () => {
  const members = []; for (const n of ['wall_p1', 'wall_p2', 'wall_p3', 'wall_p4']) members.push(await join18(n));
  const saved = { ...WALL_LIMITS };
  try {
    Object.assign(WALL_LIMITS, { posts: 6 });
    for (let i = 0; i < 6; i++) await post(members[i % 4], { text: 'filler ' + i });
    const made = await Promise.all(members.map(m => post(m, { text: 'at once #rush' })));
    const feed = await mem.list('w:feed'); eq(feed.length, 6, 'wall size');
    for (const p of made) if (!feed.includes(p.id)) eq(await mem.get('w:p:' + p.id), null, 'data left behind');
    for (const id of await mem.smembers('w:tag:rush')) if (!feed.includes(id)) throw new Error('tag points outside the wall');
    for (const m of members) for (const id of await mem.smembers('w:up:' + m.id)) if (!feed.includes(id)) throw new Error('member list points outside the wall');
  } finally { Object.assign(WALL_LIMITS, saved); }
});
await t('wall: the redis store removes list entries with LREM', async () => {
  const { redisStore } = await import('../lib/kv.mjs'); const sent = [];
  await redisStore('https://kv.test', 'k', async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{"result":1}'); }).lrem('w:feed', 'w_1');
  eq(sent[0].join(' '), 'LREM w:feed 0 w_1', 'command');
});
/* whole-clip skill rating: a fake model stands in, so tests never spend money */
const JPG = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(400);
const clip = (over = {}) => ({ sport: 'soccer', player: 'blue shirt, number 10', consent: true, duration: 42, frames: Array.from({ length: 8 }, (_, i) => ({ t: i * 5, image: JPG })), ...over });
const modelSays = (reply, seen = []) => async (url, init) => { seen.push({ url, init }); return new Response(JSON.stringify(reply), { status: 200 }); };
const answer = obj => ({ stop_reason: 'end_turn', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(obj) }] });
const GOOD = answer({ subject_found: true, summary: 'Quick on the ball.', skills: [
  { key: 'dribbling', observed: true, score: 140, confidence: 'high', evidence: 'Beats a defender at 5 s', tip: 'Use the weaker foot' },
  { key: 'shooting', observed: false, score: 55, confidence: 'low', evidence: '', tip: '' },
  { key: 'movement', observed: true, score: 60, confidence: 'medium', evidence: 'Late run at 20 s', tip: 'Scan earlier' },
  { key: 'invented', observed: true, score: 99, confidence: 'high', evidence: 'x', tip: 'y' }] });
let coach = 0;
const rate = async (body, ai, who) => { const url = new URL('http://t.test/api/acc-ratevideo'); const r = await handleAccounts(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://t.test', ...(who ? { cookie: who.cookie } : {}) }, body: JSON.stringify(body) }), url, { route: 'acc-ratevideo', ip: 'clip' + coach++, store: mem, ai }); return { s: r.status, j: await r.json() }; };
const KEY = { env: { ANTHROPIC_API_KEY: 'test-key' } };
let V;
await t('video rating: needs sign-in, an adult, consent and a server key', async () => {
  V = await join18('vic_player');
  eq((await rate(clip(), { ...KEY, fetchImpl: modelSays(GOOD) })).s, 401, 'anonymous');
  eq((await rate(clip(), { ...KEY, fetchImpl: modelSays(GOOD) }, K)).s, 403, 'under 18');
  eq((await rate(clip(), { env: {} }, V)).s, 501, 'no key');
  eq((await rate(clip({ consent: false }), { ...KEY, fetchImpl: modelSays(GOOD) }, V)).s, 400, 'consent');
  eq((await api('videostatus', { cookie: V.cookie })).s, 200, 'status route');
});
await t('video rating: rejects bad clips before calling the model', async () => {
  const seen = []; const ai = { ...KEY, fetchImpl: modelSays(GOOD, seen) };
  for (const bad of [{ sport: 'chess' }, { player: '' }, { frames: [] }, { frames: Array.from({ length: 40 }, () => ({ t: 1, image: JPG })) }, { frames: clip().frames.map(f => ({ ...f, image: 'https://evil.example/x.jpg' })) }]) eq((await rate(clip(bad), ai, V)).s, 400, JSON.stringify(Object.keys(bad)));
  eq(seen.length, 0, 'model not called');
});
await t('video rating: sends the frames and cleans the answer', async () => {
  const seen = []; const r = await rate(clip(), { ...KEY, fetchImpl: modelSays(GOOD, seen) }, V); eq(r.s, 200, 'status');
  const body = JSON.parse(seen[0].init.body); eq(body.model, 'claude-opus-5-5', 'model'); eq(body.output_config.format.type, 'json_schema', 'structured'); eq(body.fallbacks, 'default', 'fallbacks');
  eq(body.messages[0].content.filter(c => c.type === 'image').length, 8, 'frames'); eq(seen[0].init.headers['x-api-key'], 'test-key', 'key header');
  const by = Object.fromEntries(r.j.skills.map(s => [s.key, s])); eq(r.j.skills.length, 6, 'one row per skill'); eq(by.dribbling.score, 100, 'clamped'); eq(by.shooting.score, null, 'unseen has no score'); eq(by.passing.score, null, 'missing has no score'); if (by.invented) throw new Error('unknown skill kept'); eq(r.j.overall, 80, 'average of observed');
});
await t('video rating: refusals fail cleanly and each account has a daily limit', async () => {
  eq((await rate(clip(), { ...KEY, fetchImpl: modelSays({ stop_reason: 'refusal', content: [] }) }, V)).s, 502, 'refusal');
  let last = 0; for (let i = 0; i < 6; i++) last = (await rate(clip(), { ...KEY, fetchImpl: modelSays(GOOD) }, V)).s;
  eq(last, 429, 'daily limit');
});
await t('accounts: sign-in attempts are throttled', async () => { let last = 0; for (let i = 0; i < 10; i++) last = (await acc('login', { username: 'smoke_scout', password: secret() })).s; eq(last, 429, 'status'); });
await t('per-IP rate limit kicks in', async () => {
  const rs = await Promise.all(Array.from({ length: 140 }, () => get('/api/scoreboard?sport=soccer&league=eng.1')));
  const n429 = rs.filter(r => r.status === 429).length;
  if (n429 < 1) throw new Error('no 429 after 140 rapid requests');
  if (!rs.find(r => r.status === 429).headers.get('retry-after')) throw new Error('429 without Retry-After');
});

srv.kill();
rmSync(DATA, { force: true });
console.log(fails ? `\n${fails} check(s) failed` : '\nAll checks passed');
process.exitCode = fails ? 1 : 0;
