import {
  ensureSchema,
  getSql,
  getAuthUser,
  sanitizeUser,
  hashSecret,
  verifySecret,
  generateRecoveryCode,
  validateAvatar,
  readJsonBody,
  createSession,
  getRequestGameDayString,
  DAILY_REWARDS,
  FREE_TIMER_SERIES,
  CARD_BASE_STATS,
  normalizePackInventory,
  addPacksToInventory,
  packInventoryTotal,
  checkRateLimit,
  getClientIp
} from './_lib/db.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Метод не поддерживается' });
    }

    await ensureSchema();
    const user = await getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Нужно войти в аккаунт' });

    const sql = getSql();
    const body = await readJsonBody(req);
    const action = body.action;
    const progressVersion = body.progressVersion !== undefined && body.progressVersion !== null
      && Number.isFinite(Number(body.progressVersion))
      ? Math.max(0, Math.floor(Number(body.progressVersion)))
      : -1;
    const expectedUserId = body.userId !== undefined ? Number(body.userId) : null;
    if (Number.isFinite(expectedUserId) && expectedUserId !== Number(user.id)) {
      return res.status(409).json({
        conflict: true,
        error: 'Сессия изменилась',
        user: sanitizeUser(user)
      });
    }
    const freshConflictUser = async () => {
      const fresh = await getAuthUser(req);
      return fresh ? sanitizeUser(fresh) : null;
    };

    if (action === 'update-profile') {
      const nickname = body.nickname !== undefined ? String(body.nickname).trim() : user.nickname;
      if (nickname.length < 1 || nickname.length > 24 || /[<>]/.test(nickname)) {
        return res.status(400).json({ error: 'Никнейм: 1–24 символа, без < и >' });
      }

      let avatar = user.avatar;
      if (body.avatar !== undefined) {
        const valid = validateAvatar(body.avatar);
        if (!valid) {
          return res.status(400).json({ error: 'Некорректная аватарка (или файл слишком большой)' });
        }
        avatar = valid;
      }

      const updated = await sql`
        UPDATE users
        SET nickname = ${nickname}, avatar = ${avatar}
        WHERE id = ${user.id}
        RETURNING id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, progress_version, created_at
      `;
      return res.status(200).json({ user: sanitizeUser(updated[0]) });
    }

    if (action === 'update-showcase') {
      const rawList = Array.isArray(body.showcase) ? body.showcase.slice(0, 3) : [];
      const userCards = Array.isArray(user.cards_json) ? user.cards_json : [];
      const cleaned = [];
      const seen = new Set();
      for (const item of rawList) {
        const cid = typeof item === 'string' ? item : String(item?.id || '');
        if (!cid || seen.has(cid)) continue;
        const owned = userCards.find((c) => c && c.id === cid);
        if (!owned) continue;
        seen.add(cid);
        // Берём лучший экземпляр этой карты (золото > хром > минимальный float)
        const copies = userCards.filter((c) => c && c.id === cid);
        copies.sort((a, b) => {
          const va = a.variant === 'gold' ? 2 : (a.variant === 'chrome' ? 1 : 0);
          const vb = b.variant === 'gold' ? 2 : (b.variant === 'chrome' ? 1 : 0);
          if (vb !== va) return vb - va;
          return (a.floatVal ?? 0.5) - (b.floatVal ?? 0.5);
        });
        const best = copies[0];
        cleaned.push({
          id: best.id,
          name: best.name || '',
          tier: best.tier || 'common',
          variant: best.variant || 'normal',
          floatVal: typeof best.floatVal === 'number' ? best.floatVal : null
        });
      }

      const updated = await sql`
        UPDATE users
        SET showcase_json = ${JSON.stringify(cleaned)}::jsonb,
            progress_version = progress_version + 1
        WHERE id = ${user.id}
          AND progress_version = ${progressVersion}
        RETURNING id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, duel_locked_ids_json, total_opened, packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json, created_at
      `;
      if (!updated[0]) {
        return res.status(409).json({
          conflict: true,
          error: 'Прогресс изменился',
          user: await freshConflictUser()
        });
      }
      return res.status(200).json({ user: sanitizeUser(updated[0]) });
    }

    if (action === 'update-duel-locks') {
      const ownedUids = new Set(
        (Array.isArray(user.cards_json) ? user.cards_json : [])
          .map((c) => (c && c.uid != null ? String(c.uid) : null))
          .filter(Boolean)
      );
      const rawLocks = Array.isArray(body.duelLockedIds)
        ? [...new Set(body.duelLockedIds
            .map((x) => (typeof x === 'string' ? x.trim() : ''))
            .filter((x) => Boolean(x) && (Boolean(CARD_BASE_STATS[x]) || ownedUids.has(x)))
          )].slice(0, 300)
        : [];
      const updated = await sql`
        UPDATE users
        SET duel_locked_ids_json = ${JSON.stringify(rawLocks)}::jsonb,
            progress_version = progress_version + 1
        WHERE id = ${user.id}
          AND progress_version = ${progressVersion}
        RETURNING id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, duel_locked_ids_json, total_opened, packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json, created_at
      `;
      if (!updated[0]) {
        return res.status(409).json({
          conflict: true,
          error: 'Прогресс изменился',
          user: await freshConflictUser()
        });
      }
      return res.status(200).json({ user: sanitizeUser(updated[0]) });
    }

    if (action === 'claim-daily') {
      const today = getRequestGameDayString(req, 0);
      const yesterday = getRequestGameDayString(req, -1);

      if (user.last_daily_claim && today <= user.last_daily_claim) {
        return res.status(400).json({ error: 'Уже получено', user: sanitizeUser(user) });
      }

      const prevStreak = Number(user.daily_streak) || 0;
      const nextStreak = user.last_daily_claim === yesterday ? ((prevStreak % 7) + 1) : 1;
      const baseReward = DAILY_REWARDS[nextStreak - 1] || DAILY_REWARDS[0];
      const alreadyAtMaxPity = Boolean(baseReward.guaranteeEpic) && (Number(user.pity_count) || 0) >= 4;
      const packsToAdd = (baseReward.packs || 0) + (alreadyAtMaxPity ? 1 : 0);
      const reward = alreadyAtMaxPity
        ? { ...baseReward, packs: packsToAdd, bonusPackForFullPity: true }
        : baseReward;

      const inventory = normalizePackInventory(user.pack_inventory_json, user.packs_count);
      const nextInventory = addPacksToInventory(
        inventory,
        FREE_TIMER_SERIES,
        packsToAdd
      );
      const nextPacks = packInventoryTotal(nextInventory);
      const nextCoins = Math.min(999999, (Number(user.coins) || 0) + (reward.coins || 0));
      if (nextPacks - packInventoryTotal(inventory) < packsToAdd) {
        return res.status(400).json({ error: 'Освободи место для паков и забери награду', user: sanitizeUser(user) });
      }
      if (reward.coins && nextCoins - Number(user.coins) < reward.coins) {
        return res.status(400).json({ error: 'Освободи место для жетонов и забери награду', user: sanitizeUser(user) });
      }

      const updated = await sql`
        UPDATE users
        SET packs_count = ${nextPacks},
            pack_inventory_json = ${JSON.stringify(nextInventory)}::jsonb,
            packs_refill_at = CASE WHEN ${nextPacks} >= 3 THEN NULL ELSE packs_refill_at END,
            coins = ${nextCoins},
            last_coin_reason = 'daily_reward',
            daily_streak = ${nextStreak},
            last_daily_claim = ${today},
            pity_count = CASE WHEN ${Boolean(reward.guaranteeEpic)} THEN 4 ELSE pity_count END,
            progress_version = progress_version + 1
        WHERE id = ${user.id}
          AND progress_version = ${progressVersion}
          AND (last_daily_claim IS NULL OR last_daily_claim < ${today})
        RETURNING id, username, nickname, avatar, coins, packs_count, pack_inventory_json, cards_json, showcase_json, daily_streak, last_daily_claim, last_gift_date, gift_history_json, referral_count, duel_locked_ids_json, total_opened, packs_refill_at, progress_version, pity_count, upgrade_rating, craft_usage_json, created_at
      `;
      if (!updated[0]) {
        const fresh = await freshConflictUser();
        if (fresh && fresh.lastDailyClaim === today) {
          return res.status(400).json({ error: 'Уже получено', user: fresh });
        }
        return res.status(409).json({
          conflict: true,
          error: 'Прогресс изменился',
          user: fresh
        });
      }
      return res.status(200).json({
        user: sanitizeUser(updated[0]),
        reward,
        streak: nextStreak,
        serverGameDay: today
      });
    }

    if (action === 'change-password') {
      const ip = getClientIp(req);
      if (!checkRateLimit(`pw:${user.id}:${ip}`, 10, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'Слишком много попыток смены пароля' });
      }
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 6 || newPassword.length > 100) {
        return res.status(400).json({ error: 'Новый пароль должен быть от 6 символов' });
      }

      const rows = await sql`SELECT password_hash FROM users WHERE id = ${user.id} LIMIT 1`;
      if (!rows[0] || !verifySecret(currentPassword, rows[0].password_hash)) {
        return res.status(401).json({ error: 'Текущий пароль неверный' });
      }

      const newHash = hashSecret(newPassword);
      await sql`
        WITH upd AS (UPDATE users SET password_hash = ${newHash} WHERE id = ${user.id})
        DELETE FROM sessions WHERE user_id = ${user.id}
      `;
      await createSession(user.id, res, req);
      return res.status(200).json({ ok: true });
    }

    if (action === 'regenerate-recovery') {
      const nextCode = generateRecoveryCode();
      const nextHash = hashSecret(nextCode);
      await sql`UPDATE users SET recovery_code_hash = ${nextHash} WHERE id = ${user.id}`;
      return res.status(200).json({ recoveryCode: nextCode });
    }

    return res.status(400).json({ error: 'Неизвестное действие' });
  } catch (err) {
    if (err?.statusCode === 400 || err?.statusCode === 413) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('profile error:', err);
    return res.status(500).json({ error: 'Ошибка обновления профиля' });
  }
}
