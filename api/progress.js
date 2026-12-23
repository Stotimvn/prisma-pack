import { ensureSchema, getSql, getAuthUser, readJsonBody, getGlobalOpenedPacks, normalizePackInventory, normalizePityCount, normalizeUpgradeRating, normalizeCraftUsage, packInventoryTotal, sanitizeUser } from './_lib/db.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в аккаунт' });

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
    const operationType = ['pack_open', 'pack_purchase', 'craft', 'upgrade', 'sync']
      .includes(body.operationType) ? body.operationType : 'unknown';
    const sql = getSql();
    const alreadySaved = (state) => operationId && state?.last_progress_operation === operationId
      && Number(state.progress_version) === baseVersion + 1;
    const respondSaved = async (version) => res.status(200).json({
      ok: true,
      globalOpenedPacks: await getGlobalOpenedPacks(sql),
      progressVersion: Number(version) || 0
    });
    if (alreadySaved(user)) return await respondSaved(user.progress_version);

    const coins = Math.max(0, Math.min(999999, Math.floor(Number(body.coins ?? user.coins) || 0)));
    const packsCount = Math.max(0, Math.min(999, Math.floor(Number(body.packsCount ?? user.packs_count) || 0)));
    const cards = Array.isArray(body.cards) ? body.cards : user.cards_json;
    const pityCount = body.pityCount == null ? user.pity_count : normalizePityCount(body.pityCount);
    const upgradeRating = normalizeUpgradeRating(body.upgradeRating ?? user.upgrade_rating);
    const craftUsage = normalizeCraftUsage(body.craftUsage ?? user.craft_usage_json);
    const showcase = Array.isArray(body.showcase) ? body.showcase.slice(0, 3) : null;
    const duelLockedIds = Array.isArray(body.duelLockedIds)
      ? body.duelLockedIds.filter((x) => typeof x === 'string').slice(0, 100)
      : null;
    const totalOpened = Number.isFinite(Number(body.totalOpened))
      ? Math.max(0, Math.min(9999999, Math.floor(Number(body.totalOpened))))
      : null;

    const nextInventory = normalizePackInventory(
      body.packInventory !== undefined ? body.packInventory : user.pack_inventory_json,
      packsCount
    );
    const nextPacks = packInventoryTotal(nextInventory);
    const nextRefillIso = nextPacks >= 3
      ? null
      : (user.packs_refill_at ? new Date(user.packs_refill_at).toISOString() : new Date().toISOString());
    const nextShowcase = showcase !== null ? showcase : (Array.isArray(user.showcase_json) ? user.showcase_json : []);
    const nextLocked = duelLockedIds !== null ? duelLockedIds : (Array.isArray(user.duel_locked_ids_json) ? user.duel_locked_ids_json : []);
    const nextTotalOpened = Math.max(Number(user.total_opened) || 0, totalOpened || 0, cards.length);
    const updated = await sql`
      UPDATE users
      SET coins = ${coins}, last_coin_reason = ${operationType}, packs_count = ${nextPacks},
          pack_inventory_json = ${JSON.stringify(nextInventory)}::jsonb,
          packs_refill_at = ${nextRefillIso},
          cards_json = ${JSON.stringify(cards)}::jsonb,
          showcase_json = ${JSON.stringify(nextShowcase)}::jsonb,
          duel_locked_ids_json = ${JSON.stringify(nextLocked)}::jsonb,
          total_opened = ${nextTotalOpened},
          pity_count = ${pityCount},
          upgrade_rating = ${upgradeRating},
          craft_usage_json = ${JSON.stringify(craftUsage)}::jsonb,
          last_progress_operation = ${operationId},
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
            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${JSON.stringify(cards)}::jsonb) c WHERE c->>'uid' = stake.uid)
        )
      RETURNING progress_version
    `;
    if (!updated[0]) {
      const fresh = await getAuthUser(req);
      if (alreadySaved(fresh)) return await respondSaved(fresh.progress_version);
      return res.status(409).json({
        conflict: true,
        error: 'Прогресс изменился',
        user: fresh ? sanitizeUser(fresh) : null
      });
    }

    // Записываем редкие дропы в общую ленту друзей (Эпик+, Хром или Золото)
    const rawEvents = Array.isArray(body.dropEvents) ? body.dropEvents.slice(0, 40) : [body.dropEvent];
    const events = rawEvents.filter((event) => event?.cardId && event?.cardName
      && (event.tier === 'epic' || event.tier === 'legendary' || event.variant === 'chrome' || event.variant === 'gold'));
    if (events.length) {
      // Ошибка ленты не отменяет уже сохранённое открытие.
      try {
        const entries = events.map((event) => ({
          card_id: String(event.cardId).slice(0, 16),
          card_name: String(event.cardName).slice(0, 48),
          tier: String(event.tier || 'common').slice(0, 16),
          variant: String(event.variant || 'normal').slice(0, 16),
          float_val: typeof event.floatVal === 'number' ? Math.max(0, Math.min(1, event.floatVal)) : null
        }));
        await sql`
          INSERT INTO drop_events (user_id, card_id, card_name, tier, variant, float_val)
          SELECT ${user.id}, e.card_id, e.card_name, e.tier, e.variant, e.float_val
          FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
            AS e(card_id text, card_name text, tier text, variant text, float_val double precision)
        `;
        await sql`
          DELETE FROM drop_events
          WHERE id NOT IN (SELECT id FROM drop_events ORDER BY id DESC LIMIT 40)
        `;
      } catch (err) {
        console.error('progress drop events error:', err);
      }
    }

    return await respondSaved(updated[0].progress_version);
  } catch (err) {
    console.error('progress error:', err);
    return res.status(500).json({ error: 'Ошибка сохранения прогресса' });
  }
}
