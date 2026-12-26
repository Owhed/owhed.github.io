// Анонимный чат: сайт <-> Telegram-бот. Токен бота хранится в секрете BOT_TOKEN.
const MAX = 1000;            // длина сообщения
const KEEP = 180 * 864e5;    // сколько хранится переписка
const PICKS = ['who', 'past', 'friend', 'flood', 'meet', 'random', 'fan'];
const PICK_NAMES = {
  who: '🤷‍♀️ не знает, кто ты', past: '💔 человек из прошлого', friend: '❤️‍🔥 друг',
  flood: '🏆 с флудов, ролок, каналов', meet: '🙏 хочет познакомиться',
  random: '😍 случайно зашёл', fan: '💊 ярый фанат'
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(b => b.toString(16).padStart(2, '0')).join('');

let ready;
const init = db => ready ??= db.batch([
  'CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, mine INTEGER NOT NULL, text TEXT NOT NULL, time INTEGER NOT NULL, tg INTEGER)',
  'CREATE INDEX IF NOT EXISTS msgs_chat ON msgs (chat, id)',
  'CREATE INDEX IF NOT EXISTS msgs_tg ON msgs (tg)',
  'CREATE TABLE IF NOT EXISTS votes (chat TEXT PRIMARY KEY, pick TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS hits (who TEXT NOT NULL, time INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS hits_who ON hits (who, time)',
  'CREATE TABLE IF NOT EXISTS bans (chat TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)'
].map(q => db.prepare(q))).catch(e => { ready = undefined; throw e; });

const telegram = async (env, method, body) => {
  const res = await fetch(`${env.TG_API || 'https://api.telegram.org'}/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!data.ok) throw new Error('Telegram: ' + data.description);
  return data.result;
};

const page = text => new Response(
  `<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Чат</title><body style="font:18px/1.5 system-ui;max-width:32em;margin:15vh auto;padding:0 20px">${text}`,
  { headers: { 'content-type': 'text/html; charset=utf-8' } });

// Не чаще limit раз за period. IP хранится только в виде хэша и не дольше суток.
const allowed = async (db, who, limits) => {
  const now = Date.now();
  for (const [period, limit] of limits) {
    const { n } = await db.prepare('SELECT COUNT(*) n FROM hits WHERE who = ? AND time > ?').bind(who, now - period).first();
    if (n >= limit) return false;
  }
  await db.batch([
    db.prepare('INSERT INTO hits VALUES (?, ?)').bind(who, now),
    db.prepare('DELETE FROM hits WHERE time < ?').bind(now - 864e5)
  ]);
  return true;
};

const counts = async db => Object.fromEntries(
  (await db.prepare('SELECT pick, COUNT(*) n FROM votes GROUP BY pick').all()).results.map(r => [r.pick, r.n]));

// Сообщения, которые пришли боту от владельца
const fromTelegram = async (update, env) => {
  const m = update.message;
  if (!m || m.chat.type !== 'private') return;
  const db = env.DB, text = (m.text || '').trim();
  const tell = (text, more) => telegram(env, 'sendMessage', { chat_id: m.chat.id, text, ...more });
  const owner = await db.prepare("SELECT v FROM kv WHERE k = 'owner'").first();

  if (!owner) {
    if ((m.from.username || '').toLowerCase() !== env.OWNER.toLowerCase()) return;
    await db.prepare("INSERT OR IGNORE INTO kv VALUES ('owner', ?)").bind(String(m.from.id)).run();
    return tell('Готово! Сюда будут приходить анонимные сообщения с сайта. Чтобы ответить, зажми сообщение и выбери «Ответить».');
  }
  if (owner.v !== String(m.from.id)) return;
  if (text.startsWith('/start')) return tell('Чат подключён. Чтобы ответить человеку, ответь на его сообщение.');
  if (!m.reply_to_message) return tell('Ответь на конкретное сообщение, иначе непонятно, кому отправить.');

  const to = await db.prepare('SELECT chat FROM msgs WHERE tg = ? ORDER BY id DESC').bind(m.reply_to_message.message_id).first();
  if (!to) return tell('Не нашёл, чьё это сообщение. Возможно, переписка уже удалена.');
  if (text === '/ban' || text === '/unban') {
    await db.prepare(text === '/ban' ? 'INSERT OR IGNORE INTO bans VALUES (?)' : 'DELETE FROM bans WHERE chat = ?').bind(to.chat).run();
    return tell(text === '/ban' ? 'Заблокирован. Вернуть: ответь /unban.' : 'Разблокирован.');
  }
  if (!text) return tell('На сайт можно отправить только текст.', { reply_parameters: { message_id: m.message_id } });
  // tg хранится и у ответов, чтобы Telegram при повторной доставке не создал дубль
  const old = await db.prepare('SELECT id FROM msgs WHERE tg = ? AND mine = 0').bind(m.message_id).first();
  if (old) return;
  await db.prepare('INSERT INTO msgs (chat, mine, text, time, tg) VALUES (?, 0, ?, ?, ?)').bind(to.chat, text, Date.now(), m.message_id).run();
  // Реакция вместо отдельного сообщения «доставлено»
  await telegram(env, 'setMessageReaction', { chat_id: m.chat.id, message_id: m.message_id, reaction: [{ type: 'emoji', emoji: '👌' }] }).catch(() => {});
};

// Статус и библиотека Steam. Ключ хранится в секрете STEAM_KEY.
const steamApi = async (env, path, params) => {
  const res = await fetch(`${env.STEAM_API || 'https://api.steampowered.com'}/${path}/?` + new URLSearchParams({ key: env.STEAM_KEY, format: 'json', ...params }));
  if (!res.ok) throw new Error('Steam: ' + res.status);
  return (await res.json()).response;
};
const steam = async env => {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT v FROM kv WHERE k = 'steam'").first();
  const old = row && JSON.parse(row.v);
  if (old && now - old.time < 60) return old;
  try {
    if (!env.STEAM_KEY) throw new Error('Steam: нет ключа');
    const { players } = await steamApi(env, 'ISteamUser/GetPlayerSummaries/v2', { steamids: env.STEAM_ID });
    if (!players?.length) throw new Error('Steam: пустой профиль');
    let { games, gamesTime } = old || {};
    // Библиотека меняется редко, её хватает раз в 10 минут
    if (!games || now - gamesTime > 600) {
      const { games: owned } = await steamApi(env, 'IPlayerService/GetOwnedGames/v1', { steamid: env.STEAM_ID, include_appinfo: 1, include_played_free_games: 1 });
      if (owned?.length) {
        games = owned.map(g => ({
          id: g.appid, name: g.name || '', hours: Math.round((g.playtime_forever || 0) / 6) / 10,
          img: `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/capsule_184x69.jpg`,
          icon: g.img_icon_url ? `https://media.steampowered.com/steamcommunity/public/images/apps/${g.appid}/${g.img_icon_url}.jpg` : ''
        })).sort((a, b) => b.hours - a.hours);
        gamesTime = now;
      } else if (!games) throw new Error('Steam: пустая библиотека');
    }
    const data = { time: now, playing: players[0].gameextrainfo || '', full: true, games, gamesTime };
    await env.DB.prepare("INSERT INTO kv VALUES ('steam', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(data)).run();
    return data;
  } catch (e) {
    console.error(e.message);
    if (old) return old;
    throw e;
  }
};

const fromSite = async (path, req, env) => {
  const db = env.DB;
  if (path === '/votes') return { votes: await counts(db) };
  if (path === '/steam') return steam(env);
  const body = await req.json().catch(() => null);
  if (!body || !UUID.test(body.chat)) return { error: 'bad', status: 400 };
  const { chat } = body;

  if (path === '/read') {
    const { results } = await db.prepare('SELECT id, mine, text, time FROM msgs WHERE chat = ? AND id > ? ORDER BY id DESC LIMIT 200')
      .bind(chat, Number(body.after) || 0).all();
    return { msgs: results.reverse() };
  }

  const who = await hash(env.BOT_TOKEN + new Date().toISOString().slice(0, 10) + (req.headers.get('cf-connecting-ip') || ''));
  if (path === '/vote') {
    if (!PICKS.includes(body.pick)) return { error: 'bad', status: 400 };
    if (!await allowed(db, 'v' + who, [[864e5, 20]])) return { error: 'often', status: 429 };
    await db.prepare('INSERT INTO votes VALUES (?, ?) ON CONFLICT (chat) DO UPDATE SET pick = excluded.pick').bind(chat, body.pick).run();
    return { votes: await counts(db) };
  }

  if (path === '/send') {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > MAX) return { error: 'bad', status: 400 };
    if (await db.prepare('SELECT chat FROM bans WHERE chat = ?').bind(chat).first()) return { error: 'ban', status: 403 };
    const owner = await db.prepare("SELECT v FROM kv WHERE k = 'owner'").first();
    if (!owner) return { error: 'setup', status: 503 };
    if (!await allowed(db, 'm' + who, [[6e4, 6], [864e5, 80]]) || !await allowed(db, 'all', [[864e5, 500]])) return { error: 'often', status: 429 };
    const vote = await db.prepare('SELECT pick FROM votes WHERE chat = ?').bind(chat).first();
    const name = 'Аноним ' + (await hash(chat)).slice(0, 4).toUpperCase();
    const sent = await telegram(env, 'sendMessage', {
      chat_id: owner.v, text: `${name}${vote ? ` (${PICK_NAMES[vote.pick]})` : ''}\n\n${text}`, link_preview_options: { is_disabled: true }
    });
    const now = Date.now();
    const [row] = await db.batch([
      db.prepare('INSERT INTO msgs (chat, mine, text, time, tg) VALUES (?, 1, ?, ?, ?) RETURNING id, mine, text, time').bind(chat, text, now, sent.message_id),
      db.prepare('DELETE FROM msgs WHERE time < ?').bind(now - KEEP)
    ]);
    return { msg: row.results[0] };
  }
  return { error: 'none', status: 404 };
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('origin');
    const cors = { 'access-control-allow-origin': env.SITE, 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin', 'cache-control': 'no-store' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      if (!env.BOT_TOKEN) return page('Не хватает секрета BOT_TOKEN: добавь его в настройках Worker.');
      await init(env.DB);
      const secret = await hash('webhook' + env.BOT_TOKEN);

      if (url.pathname === '/telegram' && req.method === 'POST') {
        if (req.headers.get('x-telegram-bot-api-secret-token') !== secret) return new Response('no', { status: 403 });
        await fromTelegram(await req.json(), env);
        return new Response('ok');
      }
      // Открыть адрес в браузере = подключить бота к чату
      if (url.pathname === '/' && req.method === 'GET') {
        await telegram(env, 'setWebhook', { url: url.origin + '/telegram', secret_token: secret, allowed_updates: ['message'] });
        const { username } = await telegram(env, 'getMe', {});
        const owner = await env.DB.prepare("SELECT v FROM kv WHERE k = 'owner'").first();
        return page(owner ? 'Чат работает.' : `Бот подключён. Остался один шаг: <a href="https://t.me/${username}?start=1">открой @${username}</a> и нажми «Старт».`);
      }
      if (origin !== env.SITE) return new Response('no', { status: 403 });
      const { status = 200, ...data } = await fromSite(url.pathname, req, env);
      return Response.json(data, { status, headers: cors });
    } catch (e) {
      console.error(e.message);
      if (url.pathname === '/') return page('Не получилось подключить бота. Проверь токен BOT_TOKEN.');
      return Response.json({ error: 'fail' }, { status: 502, headers: cors });
    }
  }
};
