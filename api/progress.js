import { ensureSchema, getSql, getAuthUser, readJsonBody, getGlobalOpenedPacks, normalizePackInventory, packInventoryTotal, sanitizeUser } from './_lib/db.js';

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

    const coins = Math.max(0, Math.min(999999, Math.floor(Number(body.coins) || 0)));
    const packsCount = Math.max(0, Math.min(999, Math.floor(Number(body.packsCount) || 0)));
    const cards = Array.isArray(body.cards) ? body.cards.slice(0, 300) : [];
    const showcase = Array.isArray(body.showcase) ? body.showcase.slice(0, 3) : null;
    const duelLockedIds = Array.isArray(body.duelLockedIds)
      ? body.duelLockedIds.filter((x) => typeof x === 'string').slice(0, 100)
      : null;
    const totalOpened = Number.isFinite(Number(body.totalOpened))
      ? Math.max(0, Math.min(9999999, Math.floor(Number(body.totalOpened))))
      : null;

    const sql = getSql();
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
      SET coins = ${coins}, packs_count = ${nextPacks},
          pack_inventory_json = ${JSON.stringify(nextInventory)}::jsonb,
          packs_refill_at = ${nextRefillIso},
          cards_json = ${JSON.stringify(cards)}::jsonb,
          showcase_json = ${JSON.stringify(nextShowcase)}::jsonb,
          duel_locked_ids_json = ${JSON.stringify(nextLocked)}::jsonb,
          total_opened = ${nextTotalOpened},
          progress_version = progress_version + 1
      WHERE id = ${user.id}
        AND progress_version = ${baseVersion}
      RETURNING progress_version
    `;
    if (!updated[0]) {
      const fresh = await getAuthUser(req);
      return res.status(409).json({
        conflict: true,
        error: 'Прогресс изменился',
        user: fresh ? sanitizeUser(fresh) : null
      });
    }

    // Записываем редкие дропы в общую ленту друзей (Эпик+, Хром или Золото)
    const dropEvent = body.dropEvent;
    if (dropEvent && typeof dropEvent === 'object' && dropEvent.cardId && dropEvent.cardName) {
      const tier = String(dropEvent.tier || 'common');
      const variant = String(dropEvent.variant || 'normal');
      const isNotable = tier === 'epic' || tier === 'legendary' || variant === 'chrome' || variant === 'gold';
      if (isNotable) {
        const floatVal = typeof dropEvent.floatVal === 'number' ? Math.max(0, Math.min(1, dropEvent.floatVal)) : null;
        await sql`
          INSERT INTO drop_events (user_id, card_id, card_name, tier, variant, float_val)
          VALUES (${user.id}, ${String(dropEvent.cardId).slice(0, 16)}, ${String(dropEvent.cardName).slice(0, 48)}, ${tier.slice(0, 16)}, ${variant.slice(0, 16)}, ${floatVal})
        `;
        await sql`
          DELETE FROM drop_events
          WHERE id NOT IN (SELECT id FROM drop_events ORDER BY id DESC LIMIT 40)
        `;
      }
    }

    const globalOpenedPacks = await getGlobalOpenedPacks(sql);
    return res.status(200).json({
      ok: true,
      globalOpenedPacks,
      progressVersion: Number(updated[0].progress_version) || 0
    });
  } catch (err) {
    console.error('progress error:', err);
    return res.status(500).json({ error: 'Ошибка сохранения прогресса' });
  }
}
