import { ensureSchema, getSql, getAuthUser, readJsonBody } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в аккаунт' });

    const body = await readJsonBody(req);
    const coins = Math.max(0, Math.min(999999, Math.floor(Number(body.coins) || 0)));
    const packsCount = Math.max(0, Math.min(999, Math.floor(Number(body.packsCount) || 0)));
    const cards = Array.isArray(body.cards) ? body.cards.slice(0, 300) : [];

    const sql = getSql();
    await sql`
      UPDATE users
      SET coins = ${coins}, packs_count = ${packsCount}, cards_json = ${JSON.stringify(cards)}::jsonb
      WHERE id = ${user.id}
    `;
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('progress error:', err);
    return res.status(500).json({ error: 'Ошибка сохранения прогресса' });
  }
}
