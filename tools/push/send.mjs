// Отправка напоминания на телефон. Запускается из .github/workflows/push.yml.
// Секреты репозитория: VAPID_PRIVATE_KEY (ключ подписи) и PUSH_SUBSCRIPTION (ключ телефона из приложения:
// Прогресс → Уведомления → «Скопировать ключ телефона»; можно массив, если телефонов несколько).
// Текст уведомления сервер не отправляет — приложение берёт его из data/config.json → push.
import fs from 'node:fs';
import webpush from 'web-push';

const cfg = JSON.parse(fs.readFileSync(new URL('../../data/config.json', import.meta.url), 'utf8'));
const P = cfg.push || {};
const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
const subsRaw = (process.env.PUSH_SUBSCRIPTION || '').trim();
if (!priv || !subsRaw) { console.log('Секреты VAPID_PRIVATE_KEY / PUSH_SUBSCRIPTION не заданы — пропускаю.'); process.exit(0); }

// cron (UTC) → слот по Москве (UTC+3). Cron стоит на 15 минут раньше: GitHub часто запускает с задержкой.
const BY_CRON = { '5 8 * * *': '1120', '15 10 * * *': '1330', '45 17 * * *': '2100' };
const slot = (process.env.SLOT || '').trim() || BY_CRON[(process.env.SCHEDULE || '').trim()];
if (!slot) { console.log('Неизвестный слот, пропускаю.'); process.exit(0); }

if (process.env.SCHEDULE) {
  // ждём точного времени; если GitHub опоздал больше чем на 90 минут — не шлём, чтобы не будить невпопад
  const now = new Date();
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), +slot.slice(0, 2) - 3, +slot.slice(2)));
  const wait = target - now;
  if (wait > 0 && wait < 30 * 60e3) { console.log(`Жду ${Math.round(wait / 1000)} с до ${slot}`); await new Promise(r => setTimeout(r, wait)); }
  else if (-wait > 90 * 60e3) { console.log(`Опоздание ${Math.round(-wait / 60e3)} мин — пропускаю.`); process.exit(0); }
}

webpush.setVapidDetails('https://systemgnb.github.io/personal-study-planner/', P.vapidPublic, priv);
let subs = JSON.parse(subsRaw); if (!Array.isArray(subs)) subs = [subs];
let failed = 0;
for (const s of subs) {
  try {
    const r = await webpush.sendNotification(s, JSON.stringify({ slot }), { TTL: 2 * 3600, urgency: 'high', topic: 'reminder' });
    console.log('Отправлено:', r.statusCode);
  } catch (e) {
    failed++;
    console.log('Ошибка:', e.statusCode || '', e.body || e.message);
    if (e.statusCode === 404 || e.statusCode === 410) console.log('Ключ телефона устарел: включи уведомления в приложении заново и обнови секрет PUSH_SUBSCRIPTION.');
  }
}
if (failed === subs.length) process.exit(1);
