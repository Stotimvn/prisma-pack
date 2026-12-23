import { ensureSchema, getSql, getAuthUser } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Метод не поддерживается' });
    await ensureSchema();
    const viewer = await getAuthUser(req);
    if (!viewer || viewer.username !== 'bigbass') return res.status(403).json({ error: 'Нет доступа' });
    const username = String(req.query?.username || '').trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: 'Неверный ник' });
    const sql = getSql();
    const [player] = await sql`SELECT id, username, coins FROM users WHERE username = ${username}`;
    if (!player) return res.status(404).json({ error: 'Игрок не найден' });
    const entries = await sql`
      SELECT id, delta, balance_before, balance_after, reason, operation_id, created_at
      FROM coin_history WHERE user_id = ${player.id} ORDER BY id DESC LIMIT 100
    `;
    return res.status(200).json({ username: player.username, currentBalance: player.coins, entries });
  } catch (error) {
    console.error('coin history error:', error);
    return res.status(500).json({ error: 'Не удалось загрузить историю жетонов' });
  }
}
