import { ensureSchema, getSql, computeCollectionScore, getGlobalOpenedPacks } from './_lib/db.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Метод не поддерживается' });
  }

  try {
    await ensureSchema();
    const sql = getSql();

    const [rows, feedRows] = await Promise.all([
      sql`
        SELECT id, username, nickname, avatar, cards_json, showcase_json, daily_streak
        FROM users
      `,
      sql`
        SELECT e.id, e.card_id, e.card_name, e.tier, e.variant, e.float_val, e.created_at,
               u.username, u.nickname, u.avatar
        FROM drop_events e
        JOIN users u ON u.id = e.user_id
        ORDER BY e.id DESC
        LIMIT 15
      `
    ]);

    const ranked = rows
      .map((u) => {
        const cards = Array.isArray(u.cards_json) ? u.cards_json : [];
        const stats = computeCollectionScore(cards);
        const showcase = Array.isArray(u.showcase_json) ? u.showcase_json.slice(0, 3) : [];
        return {
          id: u.id,
          username: u.username,
          nickname: u.nickname,
          avatar: u.avatar,
          totalCards: cards.length,
          uniqueCards: stats.uniqueCards,
          score: stats.score,
          chromeCount: stats.chromeCount,
          goldCount: stats.goldCount,
          legendaryCount: stats.legendaryCount,
          dailyStreak: Number(u.daily_streak) || 0,
          showcase
        };
      })
      .sort((a, b) => {
        if (b.totalCards !== a.totalCards) return b.totalCards - a.totalCards;
        if (b.uniqueCards !== a.uniqueCards) return b.uniqueCards - a.uniqueCards;
        if (b.score !== a.score) return b.score - a.score;
        return a.id - b.id;
      })
      .slice(0, 50)
      .map((u, idx) => ({
        rank: idx + 1,
        username: u.username,
        nickname: u.nickname,
        avatar: u.avatar,
        totalCards: u.totalCards,
        uniqueCards: u.uniqueCards,
        score: u.score,
        chromeCount: u.chromeCount,
        goldCount: u.goldCount,
        legendaryCount: u.legendaryCount,
        dailyStreak: u.dailyStreak,
        showcase: u.showcase
      }));

    const feed = feedRows.map((f) => ({
      id: f.id,
      username: f.username,
      nickname: f.nickname,
      avatar: f.avatar,
      cardId: f.card_id,
      cardName: f.card_name,
      tier: f.tier,
      variant: f.variant || 'normal',
      floatVal: f.float_val !== null && f.float_val !== undefined ? Number(f.float_val) : null,
      createdAt: f.created_at
    }));

    const globalOpenedPacks = await getGlobalOpenedPacks(sql);
    return res.status(200).json({ leaderboard: ranked, feed, globalOpenedPacks });
  } catch (err) {
    console.error('Leaderboard API error:', err);
    return res.status(500).json({ error: 'Не удалось загрузить рейтинг' });
  }
}
