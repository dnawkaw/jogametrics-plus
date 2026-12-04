/* The shared news wall: posts, reactions, comments, polls, reposts and reports.
   Mounted into lib/accounts.mjs, which supplies sessions, the same-origin check and the error shape.
   - signed-in accounts aged 18+ only (the same rule as public profiles), both to read and to write
   - plain text only: no HTML, no images, no free-form links
   - block lists are honoured in both directions, with one answer for "blocked" and "missing"
   - storage is bounded, and deleting a post or an account removes everything that hangs off it
   Keys (all start with "w:"):
     w:feed            list of post ids, oldest first     w:p:<post>   the post
     w:r:<post>        set "user:reaction"                w:v:<post>   set "user:option" (poll votes)
     w:vl:<post>:<user> one-vote lock                     w:tag:<tag>  set of post ids
     w:c:<post>        set of comment ids                 w:x:<post>   set of removed comments that still have replies
     w:cm:<comment>    the comment
     w:up|uc|ur|uv:<user>  what a member wrote, reacted to and voted on, so it can all be removed */
import { randomBytes } from 'node:crypto';

export const WALL_LIMITS = { posts: 500, perUser: 100, comments: 200, text: 1200, comment: 600, page: 20, scan: 60 };
export const WALL_REACTIONS = ['like', 'fire', 'clap', 'wow', 'sad', 'angry'];
const SPORTS = ['soccer', 'basketball', 'hockey', 'tennis', 'volleyball'];
const POST_ID = /^w_[0-9a-f]{20}$/;
const COMMENT_ID = /^c_[0-9a-f]{16}$/;
const TAG = /^[\p{L}\p{N}_]{2,30}$/u;
const MARKUP = /<\/?[a-z][^<>]*>|<!--|<\s*\/?\s*(?:script|img|iframe|svg|object|embed|style)\b|data:\s*image\//i;
const ATTACH = {
  match: /^[^<>"\\\u0000-\u001f]{1,160}$/,
  dmatch: /^[a-z]{3,12}\/[a-z0-9.-]{2,40}\/\d{1,12}$/,
  team: /^[\p{L}\p{M}\p{N} .'’&()/-]{2,60}$/u,
  player: /^\d{1,12}$/,
};
const CARD_KINDS = { news: 'n.', espn: 'e.', result: 'r.' };
const CARD_LABELS = ['real', 'demo', 'derived'];
const NO_POST = 'That post is not available.';

/* strictly increasing within one server process, so two writes in the same millisecond keep their order */
let lastStamp = 0;
const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));

export function wallTags(text) {
  return [...new Set([...String(text).matchAll(/(?<![\p{L}\p{N}_&])#([\p{L}\p{N}_]{2,30})(?![\p{L}\p{N}_])/gu)].map(m => m[1].toLowerCase()))].slice(0, 8);
}

export function wallRoutes(h) {
  const { Fail, reply, parse, ID, limit, getUser, sessionUser, adultOnly, blockedBetween, exposure } = h;

  /* ---------- validation ---------- */
  const only = (o, keys) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Fail(400, 'Invalid request.');
    const extra = Object.keys(o).find(k => !keys.includes(k));
    if (extra !== undefined) throw new Fail(400, 'Unexpected field. Only plain text is accepted: no HTML or images.');
    return o;
  };
  function textOf(v, max, what) {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') throw new Fail(400, what + ' must be plain text.');
    const t = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f‪-‮⁦-⁩]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (t.length > max) throw new Fail(400, `${what} can be up to ${max} characters.`);
    if (MARKUP.test(t)) throw new Fail(400, 'Plain text only: HTML and embedded images are not accepted.');
    return t;
  }
  function cleanAttach(a) {
    if (a === undefined || a === null) return null;
    only(a, ['type', 'ref', 'title']);
    if (!Object.hasOwn(ATTACH, a.type) || typeof a.ref !== 'string' || !ATTACH[a.type].test(a.ref)) throw new Fail(400, 'That attachment is not recognised.');
    const title = textOf(a.title, 120, 'The attachment title');
    if (!title) throw new Fail(400, 'The attachment needs a title.');
    return { type: a.type, ref: a.ref, title };
  }
  function cleanPoll(p) {
    if (p === undefined || p === null) return null;
    only(p, ['options']);
    if (!Array.isArray(p.options) || p.options.length < 2 || p.options.length > 4) throw new Fail(400, 'A poll has 2 to 4 options.');
    const options = p.options.map(o => textOf(o, 60, 'A poll option').replace(/\n+/g, ' '));
    if (options.some(o => !o) || new Set(options.map(o => o.toLowerCase())).size !== options.length) throw new Fail(400, 'Poll options must be filled in and different.');
    return options;
  }
  /* a headline or news item passed on: the member's copy of it, never trusted as the source itself */
  function cleanCard(c) {
    only(c, ['kind', 'key', 'title', 'source', 'label', 'sport', 'url']);
    if (!Object.hasOwn(CARD_KINDS, c.kind) || typeof c.key !== 'string' || !c.key.startsWith(CARD_KINDS[c.kind]) || !/^[ner]\.[^<>"'\s\\]{1,100}$/.test(c.key)) throw new Fail(400, 'That item cannot be reposted.');
    const title = textOf(c.title, 200, 'The item title').replace(/\n+/g, ' ');
    if (!title) throw new Fail(400, 'That item cannot be reposted.');
    let url = '';
    if (c.url) {
      try {
        const u = new URL(String(c.url));
        if (u.protocol === 'https:' && /(^|\.)espn\.com$/.test(u.hostname) && !u.username && u.href.length <= 300) url = u.href;
      } catch { /* refused below */ }
      if (!url) throw new Fail(400, 'Only links to the original ESPN article are accepted.');
    }
    return { kind: c.kind, key: c.key, title, source: textOf(c.source, 60, 'The source name').replace(/\n+/g, ' '), label: CARD_LABELS.includes(c.label) ? c.label : '', sport: SPORTS.includes(c.sport) ? c.sport : '', url };
  }

  /* ---------- reading ---------- */
  const getPost = async (db, id) => (POST_ID.test(String(id)) ? parse(await db.get('w:p:' + id)) : null);
  const getComment = async (db, id) => (COMMENT_ID.test(String(id)) ? parse(await db.get('w:cm:' + id)) : null);

  /* one per request: remembers who the viewer may see */
  async function lens(db, viewer) {
    const seen = new Map(), cards = new Map();
    const following = new Set(await db.smembers('fg:' + viewer.id));
    const sees = id => {
      if (id === viewer.id) return Promise.resolve(true);
      if (!seen.has(id)) seen.set(id, (async () => !!(await getUser(db, id)) && !(await blockedBetween(db, viewer.id, id)))());
      return seen.get(id);
    };
    async function authors(ids) {
      const out = {}; let photos = 0;
      for (const id of new Set(ids.filter(Boolean))) {
        if (!await sees(id)) continue;
        if (!cards.has(id)) {
          const t = await getUser(db, id); if (!t) continue;
          const x = await exposure(db, t);
          const photo = id === viewer.id || x.open ? x.pf.photo : (x.card && x.card.photo) || '';
          cards.set(id, { id, username: t.username, name: t.name, role: t.role, org: t.org || '', photo: photo || '', listed: x.listed, following: following.has(id) });
        }
        const c = cards.get(id);
        out[id] = c.photo && ++photos > 30 ? { ...c, photo: '' } : c; // keeps the response small
      }
      return out;
    }
    return { sees, authors, following };
  }

  async function reactionsOf(db, id, viewerId) {
    const by = new Map();
    for (const m of await db.smembers('w:r:' + id)) { const [uid, kind] = m.split(':'); by.set(uid, kind); }
    const counts = {};
    for (const k of by.values()) if (WALL_REACTIONS.includes(k)) counts[k] = (counts[k] || 0) + 1;
    return { reactions: counts, total: by.size, mine: by.get(viewerId) || '' };
  }
  async function pollOf(db, p, viewerId) {
    if (!p.poll) return null;
    const by = new Map();
    for (const m of await db.smembers('w:v:' + p.id)) { const [uid, i] = m.split(':'); if (!by.has(uid)) by.set(uid, Number(i)); }
    const options = p.poll.map(t => ({ t, n: 0 }));
    for (const i of by.values()) if (options[i]) options[i].n++;
    return { options, total: by.size, mine: by.has(viewerId) ? by.get(viewerId) : null };
  }
  const base = p => ({ id: p.id, by: p.by, ts: p.ts, edited: p.edited || 0, text: p.text, sport: p.sport, tags: p.tags, attach: p.attach });
  async function shape(db, view, viewer, p) {
    let repost = null;
    if (p.repost && p.repost.card) repost = { card: p.repost.card };
    else if (p.repost) {
      const o = await getPost(db, p.repost.id);
      repost = o && await view.sees(o.by) ? { post: { ...base(o), poll: !!o.poll } } : { gone: true };
    }
    const [r, poll, comments] = await Promise.all([reactionsOf(db, p.id, viewer.id), pollOf(db, p, viewer.id), db.smembers('w:c:' + p.id)]);
    return { ...base(p), ...r, poll, repost, comments: comments.length, own: p.by === viewer.id, followed: view.following.has(p.by) };
  }
  const authorIds = posts => posts.flatMap(p => [p.by, p.repost && p.repost.post && p.repost.post.by]);

  /* loads newest-first ids into a page of posts the viewer may see */
  async function page(db, view, viewer, ids, max = WALL_LIMITS.page) {
    const posts = []; let i = 0;
    for (; i < ids.length && i < WALL_LIMITS.scan && posts.length < max; i++) {
      const p = await getPost(db, ids[i]);
      if (p && await view.sees(p.by)) posts.push(await shape(db, view, viewer, p));
    }
    return { posts, next: i < ids.length ? ids[i - 1] : null };
  }
  async function commentsOf(db, view, viewer, p) {
    const ids = [...await db.smembers('w:c:' + p.id), ...await db.smembers('w:x:' + p.id)];
    const all = (await Promise.all(ids.map(id => getComment(db, id)))).filter(Boolean).sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
    const shown = [];
    for (const c of all) shown.push(c.gone || !await view.sees(c.by) ? { id: c.id, ts: c.ts, parent: c.parent, gone: true } : { id: c.id, by: c.by, ts: c.ts, edited: c.edited || 0, text: c.text, parent: c.parent, replyTo: c.replyTo && await view.sees(c.replyTo) ? c.replyTo : '', own: c.by === viewer.id, canDelete: c.by === viewer.id || p.by === viewer.id });
    const parents = new Set(shown.filter(c => !c.gone).map(c => c.parent));
    return shown.filter(c => !c.gone || parents.has(c.id));
  }

  /* ---------- removing ---------- */
  async function wipe(db, p) {
    for (const cid of [...await db.smembers('w:c:' + p.id), ...await db.smembers('w:x:' + p.id)]) {
      const c = await getComment(db, cid);
      if (c && c.by) await db.srem('w:uc:' + c.by, p.id + ':' + cid);
      await db.del('w:cm:' + cid);
    }
    for (const m of await db.smembers('w:r:' + p.id)) await db.srem('w:ur:' + m.split(':')[0], p.id);
    for (const m of await db.smembers('w:v:' + p.id)) { const uid = m.split(':')[0]; await db.del('w:vl:' + p.id + ':' + uid); await db.srem('w:uv:' + uid, p.id); }
    for (const t of p.tags || []) await db.srem('w:tag:' + t, p.id);
    await db.del('w:p:' + p.id, 'w:r:' + p.id, 'w:c:' + p.id, 'w:x:' + p.id, 'w:v:' + p.id);
    await db.lrem('w:feed', p.id);
    await db.srem('w:up:' + p.by, p.id);
  }
  /* a comment with replies leaves an empty marker, so other people's replies keep their place */
  async function removeComment(db, c) {
    const pid = c.post;
    if (c.by) await db.srem('w:uc:' + c.by, pid + ':' + c.id);
    const live = (await Promise.all((await db.smembers('w:c:' + pid)).filter(id => id !== c.id).map(id => getComment(db, id)))).filter(Boolean);
    await db.srem('w:c:' + pid, c.id);
    if (live.some(x => x.parent === c.id)) {
      await db.set('w:cm:' + c.id, JSON.stringify({ id: c.id, post: pid, ts: c.ts, parent: '', gone: true }));
      await db.sadd('w:x:' + pid, c.id);
      return;
    }
    await db.del('w:cm:' + c.id); await db.srem('w:x:' + pid, c.id);
    if (c.parent && !live.some(x => x.parent === c.parent)) {
      const root = await getComment(db, c.parent);
      if (root && root.gone) { await db.del('w:cm:' + root.id); await db.srem('w:x:' + pid, root.id); }
    }
  }
  async function forget(db, uid) {
    for (const pid of await db.smembers('w:up:' + uid)) { const p = await getPost(db, pid); if (p) await wipe(db, p); }
    for (const ref of await db.smembers('w:uc:' + uid)) { const c = await getComment(db, ref.split(':')[1]); if (c && c.by === uid) await removeComment(db, c); }
    for (const pid of await db.smembers('w:ur:' + uid)) for (const m of await db.smembers('w:r:' + pid)) if (m.startsWith(uid + ':')) await db.srem('w:r:' + pid, m);
    for (const pid of await db.smembers('w:uv:' + uid)) {
      for (const m of await db.smembers('w:v:' + pid)) if (m.startsWith(uid + ':')) await db.srem('w:v:' + pid, m);
      await db.del('w:vl:' + pid + ':' + uid);
    }
    await db.del('w:up:' + uid, 'w:uc:' + uid, 'w:ur:' + uid, 'w:uv:' + uid);
  }

  /* ---------- shared preamble ---------- */
  async function member(db, req) { const u = await sessionUser(db, req); adultOnly(u); return u; }
  async function target(db, view, id) {
    const p = await getPost(db, id);
    if (!p || !await view.sees(p.by)) throw new Fail(404, NO_POST);
    return p;
  }
  async function commentOn(db, view, p, id) {
    const c = await getComment(db, id);
    if (!c || c.gone || c.post !== p.id || !await view.sees(c.by)) throw new Fail(404, 'That comment is not available.');
    return c;
  }
  async function oneComment(db, view, viewer, p, c) {
    return { comment: { id: c.id, by: c.by, ts: c.ts, edited: c.edited || 0, text: c.text, parent: c.parent, replyTo: c.replyTo, own: c.by === viewer.id, canDelete: c.by === viewer.id || p.by === viewer.id }, authors: await view.authors([c.by, c.replyTo]) };
  }

  const GET = {
    async wall(db, req, b, ip, url) {
      const u = await member(db, req); await limit(db, 'w-view:' + u.id, 300, 600);
      const view = await lens(db, u), q = url.searchParams;
      const single = q.get('id');
      if (single !== null) {
        const p = await target(db, view, single);
        const post = await shape(db, view, u, p), comments = await commentsOf(db, view, u, p);
        return reply(200, { posts: [post], comments, authors: await view.authors([...authorIds([post]), ...comments.flatMap(c => [c.by, c.replyTo])]), next: null });
      }
      const newest = list => [...new Set(list)].sort().reverse();
      let ids, max = WALL_LIMITS.page;
      if (q.get('ids') !== null) {
        ids = q.get('ids').split(',').filter(x => POST_ID.test(x)).slice(0, 10); max = 10;
      } else if (q.get('tag') !== null) {
        const tag = q.get('tag').toLowerCase();
        if (!TAG.test(tag)) throw new Fail(400, 'Unknown tag.');
        ids = newest(await db.smembers('w:tag:' + tag));
      } else if (q.get('by') !== null) {
        const by = q.get('by');
        if (!ID.test(by) || !await view.sees(by)) throw new Fail(404, 'That wall is not available.');
        ids = newest(await db.smembers('w:up:' + by));
      } else if (q.get('scope') === 'following') {
        const lists = await Promise.all([...view.following].slice(-100).map(id => db.smembers('w:up:' + id)));
        ids = newest(lists.flat());
      } else ids = newest(await db.list('w:feed')); // same order as the "before" position
      const before = q.get('before');
      if (before !== null) { if (!POST_ID.test(before)) throw new Fail(400, 'Unknown position.'); ids = ids.filter(id => id < before); }
      const out = await page(db, view, u, ids, max);
      return reply(200, { ...out, authors: await view.authors([...authorIds(out.posts), q.get('by')]) });
    },
    /* a cheap check for the "new posts" indicator */
    async wallhead(db, req, b, ip, url) {
      const u = await member(db, req); await limit(db, 'w-head:' + u.id, 120, 600);
      const after = String(url.searchParams.get('after') || '');
      if (after && !POST_ID.test(after)) throw new Fail(400, 'Unknown position.');
      const view = await lens(db, u);
      let count = 0; const followed = [];
      for (const id of (await db.list('w:feed')).filter(x => x > after).sort().reverse().slice(0, 30)) {
        const p = await getPost(db, id);
        if (!p || p.by === u.id || !await view.sees(p.by)) continue;
        count++;
        if (view.following.has(p.by)) { const t = await getUser(db, p.by); followed.push({ id, name: t.name, text: p.text.slice(0, 120), ts: p.ts, sport: p.sport }); }
      }
      return reply(200, { count, followed });
    },
  };

  const POST = {
    async wallpost(db, req, b) {
      const u = await member(db, req);
      only(b, ['text', 'sport', 'attach', 'poll', 'repost']);
      const text = textOf(b.text, WALL_LIMITS.text, 'A post'), attach = cleanAttach(b.attach), poll = cleanPoll(b.poll);
      const view = await lens(db, u);
      let repost = null;
      if (b.repost !== undefined && b.repost !== null) {
        only(b.repost, ['id', 'card']);
        if (poll) throw new Fail(400, 'A repost cannot carry a poll.');
        if (b.repost.card) repost = { card: cleanCard(b.repost.card) };
        else {
          let o = await target(db, view, b.repost.id);
          if (o.repost && o.repost.card && !o.text) repost = { card: o.repost.card };
          else {
            if (o.repost && o.repost.id && !o.text) o = await target(db, view, o.repost.id); // pass on the original, not an empty repost
            repost = { id: o.id };
          }
        }
      }
      if (!text && !attach && !repost) throw new Fail(400, 'Write something, or attach a match, team or player.');
      if (poll && !text) throw new Fail(400, 'Write the poll question.');
      await limit(db, 'w-post:' + u.id, 8, 600); await limit(db, 'w-postd:' + u.id, 40, 86400);
      if ((await db.smembers('w:up:' + u.id)).length >= WALL_LIMITS.perUser) throw new Fail(409, `You have ${WALL_LIMITS.perUser} posts on the wall. Delete an old one first.`);
      const now = stamp();
      const p = { id: 'w_' + now.toString(16).padStart(12, '0') + randomBytes(4).toString('hex'), by: u.id, ts: now, edited: 0, text, sport: SPORTS.includes(b.sport) ? b.sport : '', tags: wallTags(text), attach, poll, repost };
      await db.set('w:p:' + p.id, JSON.stringify(p));
      await db.sadd('w:up:' + u.id, p.id);
      for (const t of p.tags) await db.sadd('w:tag:' + t, p.id);
      /* add first, then wipe whatever is over the limit: trimming the list alone would leave the data of
         the dropped posts behind when two members post at the same moment (the cap here is only a backstop) */
      await db.push('w:feed', p.id, WALL_LIMITS.posts * 4);
      const ids = await db.list('w:feed');
      for (const old of ids.slice(0, Math.max(0, ids.length - WALL_LIMITS.posts))) {
        const o = await getPost(db, old);
        if (o) await wipe(db, o); else await db.lrem('w:feed', old);
      }
      const post = await shape(db, view, u, p);
      return reply(201, { post, authors: await view.authors(authorIds([post])) });
    },
    async walledit(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'text']); await limit(db, 'w-edit:' + u.id, 30, 600);
      const view = await lens(db, u), p = await target(db, view, b.id);
      if (p.by !== u.id) throw new Fail(403, 'You can edit only your own posts.');
      const text = textOf(b.text, WALL_LIMITS.text, 'A post');
      if (!text && (p.poll || (!p.attach && !p.repost))) throw new Fail(400, 'The post cannot be empty.');
      const tags = wallTags(text);
      for (const t of p.tags.filter(t => !tags.includes(t))) await db.srem('w:tag:' + t, p.id);
      for (const t of tags) await db.sadd('w:tag:' + t, p.id);
      Object.assign(p, { text, tags, edited: Date.now() });
      await db.set('w:p:' + p.id, JSON.stringify(p));
      const post = await shape(db, view, u, p);
      return reply(200, { post, authors: await view.authors(authorIds([post])) });
    },
    async walldelete(db, req, b) {
      const u = await member(db, req); only(b, ['id']); await limit(db, 'w-del:' + u.id, 60, 600);
      const p = await target(db, await lens(db, u), b.id);
      if (p.by !== u.id) throw new Fail(403, 'You can delete only your own posts.');
      await wipe(db, p);
      return reply(200, { ok: true });
    },
    async wallreact(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'kind']); await limit(db, 'w-react:' + u.id, 120, 600);
      if (b.kind !== '' && !WALL_REACTIONS.includes(b.kind)) throw new Fail(400, 'Unknown reaction.');
      const p = await target(db, await lens(db, u), b.id);
      for (const m of await db.smembers('w:r:' + p.id)) if (m.startsWith(u.id + ':')) await db.srem('w:r:' + p.id, m);
      if (b.kind) { await db.sadd('w:r:' + p.id, u.id + ':' + b.kind); await db.sadd('w:ur:' + u.id, p.id); }
      else await db.srem('w:ur:' + u.id, p.id);
      return reply(200, await reactionsOf(db, p.id, u.id));
    },
    async wallvote(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'option']); await limit(db, 'w-vote:' + u.id, 60, 600);
      const p = await target(db, await lens(db, u), b.id);
      if (!p.poll || !Number.isInteger(b.option) || b.option < 0 || b.option >= p.poll.length) throw new Fail(400, 'Unknown poll option.');
      if (!await db.set('w:vl:' + p.id + ':' + u.id, String(b.option), { nx: true })) throw new Fail(409, 'You have already voted in this poll.');
      await db.sadd('w:v:' + p.id, u.id + ':' + b.option); await db.sadd('w:uv:' + u.id, p.id);
      return reply(200, { poll: await pollOf(db, p, u.id) });
    },
    async wallcomment(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'text', 'parent']);
      const view = await lens(db, u), p = await target(db, view, b.id);
      const text = textOf(b.text, WALL_LIMITS.comment, 'A comment');
      if (!text) throw new Fail(400, 'Write a comment.');
      let parent = '', replyTo = '';
      if (b.parent) { const to = await commentOn(db, view, p, b.parent); parent = to.parent || to.id; replyTo = to.by; }
      await limit(db, 'w-com:' + u.id, 20, 600); await limit(db, 'w-comd:' + u.id, 200, 86400);
      if ((await db.smembers('w:c:' + p.id)).length + (await db.smembers('w:x:' + p.id)).length >= WALL_LIMITS.comments) throw new Fail(409, 'This discussion is full.');
      const c = { id: 'c_' + randomBytes(8).toString('hex'), post: p.id, by: u.id, ts: stamp(), edited: 0, text, parent, replyTo };
      await db.set('w:cm:' + c.id, JSON.stringify(c)); await db.sadd('w:c:' + p.id, c.id); await db.sadd('w:uc:' + u.id, p.id + ':' + c.id);
      return reply(201, await oneComment(db, view, u, p, c));
    },
    async walleditcomment(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'comment', 'text']); await limit(db, 'w-edit:' + u.id, 30, 600);
      const view = await lens(db, u), p = await target(db, view, b.id), c = await commentOn(db, view, p, b.comment);
      if (c.by !== u.id) throw new Fail(403, 'You can edit only your own comments.');
      const text = textOf(b.text, WALL_LIMITS.comment, 'A comment');
      if (!text) throw new Fail(400, 'The comment cannot be empty.');
      Object.assign(c, { text, edited: Date.now() });
      await db.set('w:cm:' + c.id, JSON.stringify(c));
      return reply(200, await oneComment(db, view, u, p, c));
    },
    /* your own comment, or any comment under your own post */
    async walluncomment(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'comment']); await limit(db, 'w-del:' + u.id, 60, 600);
      const view = await lens(db, u), p = await target(db, view, b.id), c = await getComment(db, b.comment);
      if (!c || c.gone || c.post !== p.id) throw new Fail(404, 'That comment is not available.');
      if (c.by !== u.id && p.by !== u.id) throw new Fail(403, 'You can delete only your own comments, or comments under your posts.');
      await removeComment(db, c);
      return reply(200, { ok: true });
    },
    async wallreport(db, req, b) {
      const u = await member(db, req); only(b, ['id', 'comment', 'reason']);
      const reason = textOf(b.reason, 500, 'The reason');
      if (reason.length < 5) throw new Fail(400, 'Say briefly what happened.');
      const view = await lens(db, u), p = await target(db, view, b.id);
      const c = b.comment ? await commentOn(db, view, p, b.comment) : null;
      const about = (c || p).by;
      if (about === u.id) throw new Fail(400, 'You cannot report yourself.');
      await limit(db, 'rep:' + u.id, 10, 86400);
      await db.push('reports', JSON.stringify({ by: u.id, about, post: p.id, comment: c ? c.id : '', excerpt: (c || p).text.slice(0, 200), reason, ts: Date.now() }), 1000);
      return reply(201, { ok: true, about });
    },
  };

  return { GET, POST, forget };
}
