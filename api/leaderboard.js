import { ensureSchema, getSql, computeCollectionScore, getGlobalOpenedPacks, extractCollectionBadges } from './_lib/db.js';
import { OPEN_SERIES_ORDER, getCardSeriesById } from './_lib/economy.js';

let _leaderboardCache = { data: null, at: 0 };

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Метод не поддерживается' });
  }

  try {
    if (_leaderboardCache.data && Date.now() - _leaderboardCache.at < 5000) {
      return res.status(200).json(_leaderboardCache.data);
    }

    await ensureSchema();
    const sql = getSql();

    const [rows, feedRows, globalOpenedPacks] = await Promise.all([
      sql`
        SELECT id, username, nickname, avatar, cards_json, showcase_json, daily_streak, claimed_collections_json
        FROM users
      `,
      sql`
        SELECT e.id, e.card_id, e.card_name, e.tier, e.variant, e.float_val, e.created_at,
               u.username, u.nickname, u.avatar
        FROM drop_events e
        JOIN users u ON u.id = e.user_id
        ORDER BY e.id DESC
        LIMIT 15
      `,
      getGlobalOpenedPacks(sql)
    ]);

    const ranked = rows
      .map((u) => {
        const rawCards = Array.isArray(u.cards_json) ? u.cards_json : [];
        const cards = rawCards.filter((c) => c && OPEN_SERIES_ORDER.includes(getCardSeriesById(c.id)));
        const stats = computeCollectionScore(cards);
        const showcase = (Array.isArray(u.showcase_json) ? u.showcase_json : [])
          .filter((s) => s && OPEN_SERIES_ORDER.includes(getCardSeriesById(typeof s === 'string' ? s : s.id)))
          .slice(0, 3);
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
          collectionBadges: extractCollectionBadges(u.claimed_collections_json),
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
        collectionBadges: u.collectionBadges,
        showcase: u.showcase
      }));

    const feed = feedRows
      .filter((f) => OPEN_SERIES_ORDER.includes(getCardSeriesById(f.card_id)))
      .map((f) => ({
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

    const payload = { leaderboard: ranked, feed, globalOpenedPacks };
    _leaderboardCache = { data: payload, at: Date.now() };
    return res.status(200).json(payload);
  } catch (err) {
    console.error('Leaderboard API error:', err);
    return res.status(500).json({ error: 'Не удалось загрузить рейтинг' });
  }
}
