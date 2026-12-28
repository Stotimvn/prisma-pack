import {
  ensureSchema,
  getSql,
  getAuthUser,
  sanitizeUser,
  readJsonBody,
  getGlobalOpenedPacks,
  invalidateGlobalOpenedPacks,
  getRequestGameDayString,
  CARD_BASE_STATS
} from './_lib/db.js';
import {
  openServerPacks,
  buyServerPacks,
  craftServerCards,
  upgradeServerCards,
  deleteServerCards,
  claimServerCollection
} from './_lib/economy.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в профиль' });

    const sql = getSql();
    const body = await readJsonBody(req);
    const expectedUserId = body.userId !== undefined ? Number(body.userId) : null;
    if (Number.isFinite(expectedUserId) && expectedUserId !== Number(user.id)) {
      return res.status(409).json({
        conflict: true,
        error: 'Сессия изменилась',
        user: sanitizeUser(user)
      });
    }

    const baseVersion = body.progressVersion !== undefined && body.progressVersion !== null
      && Number.isFinite(Number(body.progressVersion))
      ? Math.max(0, Math.floor(Number(body.progressVersion)))
      : -1;
    const operationId = typeof body.operationId === 'string' && body.operationId.length <= 64
      ? body.operationId : null;
    const alreadySaved = (state) => operationId && state?.last_progress_operation === operationId
      && Number(state.progress_version) === baseVersion + 1;

    if (alreadySaved(user)) {
      const savedResult = (user.last_progress_result_json && typeof user.last_progress_result_json === 'object')
        ? user.last_progress_result_json : {};
      return res.status(200).json({
        ok: true,
        progressVersion: Number(user.progress_version),
        user: sanitizeUser(user),
        globalOpenedPacks: await getGlobalOpenedPacks(sql),
        ...savedResult
      });
    }

    const action = String(body.action || '');
    const gameDay = getRequestGameDayString(req, 0);
    let outcome = null;

    if (action === 'open-pack') {
      outcome = openServerPacks({ user, series: body.series, count: body.count });
    } else if (action === 'buy-pack') {
      outcome = buyServerPacks({ user, series: body.series, quantity: body.quantity });
    } else if (action === 'craft') {
      outcome = craftServerCards({ user, cardIds: body.cardIds, gameDay });
    } else if (action === 'upgrade') {
      outcome = upgradeServerCards({
        user,
        sourceUids: body.sourceUids,
        targetId: body.targetId,
        targetVariant: body.targetVariant
      });
    } else if (action === 'delete-cards') {
      outcome = deleteServerCards({ user, counts: body.counts });
    } else if (action === 'claim-collection') {
      outcome = claimServerCollection({
        user,
        series: body.series,
        track: body.track,
        milestone: body.milestone
      });
    } else {
      return res.status(400).json({ error: 'Неподдерживаемое игровое действие' });
    }

    if (outcome?.error) {
      return res.status(400).json({ error: outcome.error, user: sanitizeUser(user) });
    }

    const nextCoins = outcome.coins !== undefined ? outcome.coins : (Number(user.coins) || 0);
    const nextCards = outcome.cards !== undefined ? outcome.cards : (Array.isArray(user.cards_json) ? user.cards_json : []);
    const nextInventory = outcome.packInventory !== undefined ? outcome.packInventory : user.pack_inventory_json;
    const nextPacks = outcome.packsCount !== undefined ? outcome.packsCount : (Number(user.packs_count) || 0);
    const nextPity = outcome.pityCount !== undefined ? outcome.pityCount : (Number(user.pity_count) || 0);
    const nextRating = outcome.upgradeRating !== undefined ? outcome.upgradeRating : (Number(user.upgrade_rating) || 0);
    const nextCraftUsage = outcome.craftUsage !== undefined ? outcome.craftUsage : (user.craft_usage_json || {});
    const nextClaimedCollections = outcome.claimedCollections !== undefined
      ? outcome.claimedCollections
      : (Array.isArray(user.claimed_collections_json) ? user.claimed_collections_json : []);
    const nextTotalOpened = outcome.totalOpened !== undefined ? outcome.totalOpened : (Number(user.total_opened) || 0);
    const nextRefillIso = nextPacks >= 3
      ? null
      : (user.packs_refill_at ? new Date(user.packs_refill_at).toISOString() : new Date().toISOString());

    const ownedCardIds = new Set(nextCards.map((c) => c?.id).filter(Boolean));
    const ownedCardUids = new Set(
      nextCards.map((c) => (c?.uid != null ? String(c.uid) : null)).filter(Boolean)
    );
    const nextShowcase = (Array.isArray(user.showcase_json) ? user.showcase_json : [])
      .filter((s) => ownedCardIds.has(typeof s === 'string' ? s : s?.id))
      .slice(0, 3);
    const nextDuelLocks = (Array.isArray(user.duel_locked_ids_json) ? user.duel_locked_ids_json : [])
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter((x) => Boolean(x) && (Boolean(CARD_BASE_STATS[x]) || ownedCardUids.has(x)))
      .slice(0, 300);

    const resultSummary = {};
    if (outcome.reveals) resultSummary.reveals = outcome.reveals;
    if (outcome.bought !== undefined) resultSummary.bought = outcome.bought;
    if (outcome.card !== undefined) resultSummary.card = outcome.card;
    if (outcome.reveal !== undefined) resultSummary.reveal = outcome.reveal;
    if (outcome.cashbackCard !== undefined) resultSummary.cashbackCard = outcome.cashbackCard;
    if (outcome.isWin !== undefined) resultSummary.isWin = outcome.isWin;
    if (outcome.chance !== undefined) resultSummary.chance = outcome.chance;
    if (outcome.ratingGain !== undefined) resultSummary.ratingGain = outcome.ratingGain;
    if (outcome.sourceCount !== undefined) resultSummary.sourceCount = outcome.sourceCount;
    if (outcome.collectionReward !== undefined) resultSummary.collectionReward = outcome.collectionReward;

    const updated = await sql`
      UPDATE users
      SET coins = ${nextCoins},
          last_coin_reason = ${outcome.operationType || action},
          packs_count = ${nextPacks},
          pack_inventory_json = ${JSON.stringify(nextInventory)}::jsonb,
          packs_refill_at = ${nextRefillIso},
          cards_json = ${JSON.stringify(nextCards)}::jsonb,
          showcase_json = ${JSON.stringify(nextShowcase)}::jsonb,
          duel_locked_ids_json = ${JSON.stringify(nextDuelLocks)}::jsonb,
          total_opened = ${nextTotalOpened},
          pity_count = ${nextPity},
          upgrade_rating = ${nextRating},
          craft_usage_json = ${JSON.stringify(nextCraftUsage)}::jsonb,
          claimed_collections_json = ${JSON.stringify(nextClaimedCollections)}::jsonb,
          last_progress_operation = ${operationId},
          last_progress_result_json = ${JSON.stringify(resultSummary)}::jsonb,
          progress_version = progress_version + 1
      WHERE id = ${user.id}
        AND progress_version = ${baseVersion}
        AND NOT EXISTS (
          SELECT 1 FROM duels d
          CROSS JOIN LATERAL (
            SELECT CASE WHEN d.p1_id = users.id THEN d.p1_stake_uid ELSE d.p2_stake_uid END AS uid
          ) stake
          WHERE (d.p1_id = users.id OR d.p2_id = users.id)
            AND NOT d.is_match_over AND d.status IN ('active', 'resolved', 'resolving')
            AND stake.uid IS NOT NULL
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(users.cards_json) c WHERE c->>'uid' = stake.uid)
            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${JSON.stringify(nextCards)}::jsonb) c WHERE c->>'uid' = stake.uid)
        )
      RETURNING id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json,
                showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json,
                referral_count, duel_cooldowns_json, duel_locked_ids_json, total_opened,
                packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json,
                claimed_collections_json, created_at
    `;

    if (!updated[0]) {
      const fresh = await getAuthUser(req);
      if (alreadySaved(fresh)) {
        const savedResult = (fresh.last_progress_result_json && typeof fresh.last_progress_result_json === 'object')
          ? fresh.last_progress_result_json : {};
        return res.status(200).json({
          ok: true,
          progressVersion: Number(fresh.progress_version),
          user: sanitizeUser(fresh),
          globalOpenedPacks: await getGlobalOpenedPacks(sql),
          ...savedResult
        });
      }
      return res.status(409).json({
        conflict: true,
        error: 'Прогресс изменился',
        user: fresh ? sanitizeUser(fresh) : null
      });
    }

    const dropEvents = Array.isArray(outcome.dropEvents) ? outcome.dropEvents.slice(0, 12) : [];
    for (const ev of dropEvents) {
      await sql`
        INSERT INTO drop_events (user_id, card_id, card_name, tier, variant, float_val)
        VALUES (${user.id}, ${ev.cardId}, ${ev.cardName}, ${ev.tier}, ${ev.variant || 'normal'}, ${ev.floatVal})
      `;
    }
    if (dropEvents.length > 0) {
      await sql`
        DELETE FROM drop_events WHERE id NOT IN (SELECT id FROM drop_events ORDER BY id DESC LIMIT 40)
      `;
    }

    if (action === 'open-pack') invalidateGlobalOpenedPacks();
    const globalOpenedPacks = await getGlobalOpenedPacks(sql);
    const responsePayload = {
      ok: true,
      progressVersion: Number(updated[0].progress_version),
      user: sanitizeUser(updated[0]),
      globalOpenedPacks,
      ...resultSummary
    };

    return res.status(200).json(responsePayload);
  } catch (err) {
    if (err?.statusCode === 400 || err?.statusCode === 413) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('progress error:', err);
    return res.status(500).json({ error: 'Ошибка сохранения прогресса' });
  }
}
