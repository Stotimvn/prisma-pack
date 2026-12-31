import crypto from 'node:crypto';
import { CARD_BASE_STATS, normalizePackInventory, addPacksToInventory, packInventoryTotal, normalizePityCount, normalizeUpgradeRating, normalizeCraftUsage, getUtcDayString } from './db.js';

export const OPEN_SERIES_ORDER = ['s1', 's2', 's3'];
export const SERIES_02_IDS = new Set(['#019', '#020', '#021', '#022', '#023', '#024', '#025', '#026', '#027']);
export const SERIES_03_IDS = new Set(['#028', '#029', '#030', '#031', '#032', '#033', '#034', '#035', '#036', '#037', '#038', '#039']);

export const PACK_PRICE = 120;
export const PACK_ALBUM_CAPACITY = 300;
export const MAX_PACK_INVENTORY = 999;

export const DUP_REWARDS = { common: 15, rare: 30, epic: 60, legendary: 120 };
export const CRAFT_COST = { common: 40, rare: 100 };
export const NEXT_TIER = { common: 'rare', rare: 'epic' };
export const MAX_DAILY_CRAFTS = 10;

export const BONUS_UPGRADE = { chance: 0.08, legendaryShare: 0.22 };
export const UPGRADE_TIER_VALUE = { common: 30, rare: 105, epic: 370, legendary: 1350 };
export const UPGRADE_VAR_MULT = { normal: 1, chrome: 8.8, gold: 44 };
export const UPGRADE_MIN_CHANCE = 1;
export const UPGRADE_MAX_CHANCE = 80;
export const UPGRADE_CASHBACK_THRESHOLD = 370;

export function getCardSeriesById(cardId) {
  if (!cardId) return 's1';
  if (SERIES_03_IDS.has(cardId)) return 's3';
  if (SERIES_02_IDS.has(cardId)) return 's2';
  return 's1';
}

export const ALL_DECK_ITEMS = Object.entries(CARD_BASE_STATS).map(([id, info]) => ({
  id,
  name: info.name,
  tier: info.tier,
  vibe: info.vibe,
  series: getCardSeriesById(id)
}));

export const UPGRADE_TIER_VIBE_AVG = (() => {
  const sums = {};
  for (const item of ALL_DECK_ITEMS) {
    if (!sums[item.tier]) sums[item.tier] = { total: 0, count: 0 };
    sums[item.tier].total += item.vibe;
    sums[item.tier].count += 1;
  }
  return Object.fromEntries(
    Object.entries(sums).map(([tier, v]) => [tier, v.total / v.count])
  );
})();

export function secureRandom() {
  return crypto.randomInt(0, 0x100000000) / 0x100000000;
}

export function secureInt(maxExclusive) {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) return 0;
  return crypto.randomInt(0, maxExclusive);
}

export function rollCS2Float() {
  const r = secureRandom();
  let val = 0.5;
  if (r < 0.08) val = 0.001 + secureRandom() * 0.069;
  else if (r < 0.30) val = 0.07 + secureRandom() * 0.08;
  else if (r < 0.72) val = 0.15 + secureRandom() * 0.23;
  else if (r < 0.92) val = 0.38 + secureRandom() * 0.07;
  else val = 0.45 + secureRandom() * 0.54;
  return Math.round(val * 10000) / 10000;
}

export function compareCardCopiesBestFirst(a, b) {
  const rank = { normal: 0, chrome: 1, gold: 2 };
  const va = rank[a?.variant] || 0;
  const vb = rank[b?.variant] || 0;
  if (vb !== va) return vb - va;
  return (typeof a?.floatVal === 'number' ? a.floatVal : 0.5) - (typeof b?.floatVal === 'number' ? b.floatVal : 0.5);
}

export function isBetterThanOwned(newCard, ownedCopies) {
  if (!ownedCopies || ownedCopies.length === 0) return false;
  const best = [...ownedCopies].sort(compareCardCopiesBestFirst)[0];
  const rank = { normal: 0, chrome: 1, gold: 2 };
  const vNew = rank[newCard?.variant] || 0;
  const vOld = rank[best?.variant] || 0;
  if (vNew !== vOld) return vNew > vOld;
  return (typeof newCard?.floatVal === 'number' ? newCard.floatVal : 0.5) < (typeof best?.floatVal === 'number' ? best.floatVal : 0.5) - 0.03;
}

export function serializeCard(card) {
  const out = { uid: String(card.uid), id: String(card.id), name: String(card.name), tier: String(card.tier) };
  if (card.variant && card.variant !== 'normal') out.variant = card.variant;
  if (typeof card.floatVal === 'number') out.floatVal = card.floatVal;
  if (typeof card.wearSeed === 'number') out.wearSeed = card.wearSeed;
  return out;
}

export function sanitizeOwnedCard(raw, allowLockedSeries = false) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const base = CARD_BASE_STATS[id];
  if (!base) return null;
  if (!allowLockedSeries && !OPEN_SERIES_ORDER.includes(getCardSeriesById(id))) return null;
  const variant = raw.variant === 'gold' || raw.variant === 'chrome' ? raw.variant : 'normal';
  const floatVal = typeof raw.floatVal === 'number' && Number.isFinite(raw.floatVal)
    ? Math.round(Math.max(0.0001, Math.min(0.9999, raw.floatVal)) * 10000) / 10000
    : rollCS2Float();
  const wearSeed = typeof raw.wearSeed === 'number' && Number.isFinite(raw.wearSeed)
    ? Math.max(1, Math.min(999999, Math.floor(raw.wearSeed)))
    : (1 + secureInt(999999));
  const uid = raw.uid ? String(raw.uid).slice(0, 64) : crypto.randomUUID();
  return serializeCard({ uid, id, name: base.name, tier: base.tier, variant, floatVal, wearSeed });
}

export function sanitizeGuestCardsForRegistration(rawCards) {
  if (!Array.isArray(rawCards)) return [];
  const out = [];
  const seenUids = new Set();
  for (const raw of rawCards.slice(0, PACK_ALBUM_CAPACITY)) {
    const clean = sanitizeOwnedCard(raw, false);
    if (!clean || seenUids.has(clean.uid)) continue;
    seenUids.add(clean.uid);
    out.push(clean);
  }
  return out;
}

export function rollCardModifiers(deckItem) {
  const vr = secureRandom();
  let variant = 'normal';
  if (vr < 0.02) variant = 'gold';
  else if (vr < 0.12) variant = 'chrome';
  const floatVal = rollCS2Float();
  const wearSeed = 1 + secureInt(999999);
  return {
    uid: crypto.randomUUID(),
    id: deckItem.id,
    name: deckItem.name,
    tier: deckItem.tier,
    variant,
    floatVal,
    wearSeed
  };
}

export function packTierWeights(pity) {
  if (pity >= 4) return { common: 0, rare: 0, epic: 0.8, legendary: 0.2 };
  const legendary = pity === 3 ? 0.08 : 0.04;
  const epic = pity === 3 ? 0.24 : 0.11;
  const rare = 0.27;
  return { common: 1 - (legendary + epic + rare), rare, epic, legendary };
}

export function rollPackCard(series, pityAtRoll, ownedCards, recentPullIds = []) {
  const r = secureRandom();
  let tier = 'common';
  let isFakeout = false;

  if (pityAtRoll >= 4) {
    tier = r < 0.20 ? 'legendary' : 'epic';
  } else {
    const { legendary, epic, rare } = packTierWeights(pityAtRoll);
    if (r < legendary) tier = 'legendary';
    else if (r < legendary + epic) tier = 'epic';
    else if (r < legendary + epic + rare) tier = 'rare';
  }

  if ((tier === 'common' || tier === 'rare') && secureRandom() < BONUS_UPGRADE.chance) {
    isFakeout = true;
    tier = secureRandom() < BONUS_UPGRADE.legendaryShare ? 'legendary' : 'epic';
  }

  const seriesDeck = ALL_DECK_ITEMS.filter((c) => c.series === series);
  let pool = seriesDeck.filter((c) => c.tier === tier);
  if (!pool.length) pool = seriesDeck;

  const ownedSet = new Set((ownedCards || []).map((c) => c?.id).filter(Boolean));
  const weights = pool.map((card) => {
    let w = 1.0;
    if ((tier === 'common' || tier === 'rare') && !ownedSet.has(card.id)) w *= 1.45;
    if (recentPullIds.length > 0 && card.id === recentPullIds[0]) w *= 0.22;
    else if (recentPullIds.length > 1 && card.id === recentPullIds[1]) w *= 0.48;
    else if (recentPullIds.length > 2 && recentPullIds[2] === card.id) w *= 0.72;
    return w;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  let pick = secureRandom() * totalWeight;
  let picked = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    pick -= weights[i];
    if (pick <= 0) {
      picked = pool[i];
      break;
    }
  }
  recentPullIds.unshift(picked.id);
  if (recentPullIds.length > 4) recentPullIds.length = 4;

  return { card: rollCardModifiers(picked), isFakeout };
}

export function getDropDetails(card, ownedCards) {
  const ownedCopies = (ownedCards || []).filter((c) => c && c.id === card.id);
  const isDuplicate = ownedCopies.length > 0;
  return {
    isDuplicate,
    isUpgradeCopy: isDuplicate && isBetterThanOwned(card, ownedCopies),
    reward: isDuplicate ? (DUP_REWARDS[card.tier] || 15) : 0
  };
}

export function buildDropEvent(card) {
  if (!card) return null;
  const isNotable = card.tier === 'epic' || card.tier === 'legendary' || card.variant === 'chrome' || card.variant === 'gold';
  if (!isNotable) return null;
  return {
    cardId: card.id,
    cardName: card.name,
    tier: card.tier,
    variant: card.variant || 'normal',
    floatVal: typeof card.floatVal === 'number' ? card.floatVal : null
  };
}

export function getCardUpgradeValue(card, overrideVar = null) {
  if (!card || !CARD_BASE_STATS[card.id]) return 0;
  const baseInfo = CARD_BASE_STATS[card.id];
  const tier = baseInfo.tier;
  const base = UPGRADE_TIER_VALUE[tier] || 30;
  const avgVibe = UPGRADE_TIER_VIBE_AVG[tier] || 100;
  const vibeFactor = baseInfo.vibe > 0 ? baseInfo.vibe / avgVibe : 1;
  const v = overrideVar || card.variant || 'normal';
  return Math.round(base * vibeFactor * (UPGRADE_VAR_MULT[v] || 1));
}

export function computeUpgradeChance(sourceCards, targetId, targetVariant = 'normal') {
  const target = ALL_DECK_ITEMS.find((d) => d.id === targetId);
  if (!Array.isArray(sourceCards) || !sourceCards.length || !target) return 0;
  const srcVal = sourceCards.reduce((sum, card) => sum + getCardUpgradeValue(card), 0);
  const tgtVal = getCardUpgradeValue({ id: target.id, tier: target.tier, variant: targetVariant }, targetVariant);
  if (tgtVal <= srcVal || srcVal <= 0) return 0;
  const rawPct = (srcVal / tgtVal) * 92;
  return Math.round(Math.max(0, Math.min(UPGRADE_MAX_CHANCE, rawPct)) * 10) / 10;
}

export function openServerPacks({ user, series, count }) {
  if (!OPEN_SERIES_ORDER.includes(series)) {
    return { error: 'Эта серия пока закрыта для открытия' };
  }
  const safeCount = Math.floor(Number(count) || 0);
  if (safeCount < 1 || safeCount > 50) {
    return { error: 'Некорректное количество паков' };
  }
  const inventory = normalizePackInventory(user.pack_inventory_json, user.packs_count);
  if ((inventory[series] || 0) < safeCount) {
    return { error: 'Недостаточно паков выбранной серии' };
  }
  const cards = Array.isArray(user.cards_json) ? [...user.cards_json] : [];
  if (cards.length + safeCount > PACK_ALBUM_CAPACITY) {
    return { error: 'В альбоме не хватает места для карт из этих паков' };
  }

  let nextCoins = Number(user.coins) || 0;
  let nextPity = normalizePityCount(user.pity_count);
  const reveals = [];
  const dropEvents = [];
  const recentPullIds = [];

  for (let i = 0; i < safeCount; i++) {
    const { card, isFakeout } = rollPackCard(series, nextPity, cards, recentPullIds);
    const details = getDropDetails(card, cards);
    const serialized = serializeCard(card);
    reveals.push({ card: serialized, isFakeout, ...details });
    cards.unshift(serialized);
    nextCoins = Math.min(999999, nextCoins + details.reward);
    nextPity = card.tier === 'epic' || card.tier === 'legendary' ? 0 : Math.min(4, nextPity + 1);
    const ev = buildDropEvent(serialized);
    if (ev) dropEvents.push(ev);
  }

  const nextInventory = { ...inventory, [series]: inventory[series] - safeCount };
  const nextPacks = packInventoryTotal(nextInventory);
  const nextTotalOpened = Math.max((Number(user.total_opened) || 0) + safeCount, cards.length);

  return {
    coins: nextCoins,
    packsCount: nextPacks,
    packInventory: nextInventory,
    cards,
    pityCount: nextPity,
    totalOpened: Math.min(9999999, nextTotalOpened),
    operationType: 'pack_open',
    reveals,
    dropEvents
  };
}

export function buyServerPacks({ user, series, quantity }) {
  if (!OPEN_SERIES_ORDER.includes(series)) {
    return { error: 'Эта серия пока закрыта для покупки' };
  }
  const qty = Math.floor(Number(quantity) || 0);
  if (qty < 1 || qty > 50) {
    return { error: 'Некорректное количество паков' };
  }
  const inventory = normalizePackInventory(user.pack_inventory_json, user.packs_count);
  const curTotal = packInventoryTotal(inventory);
  if (curTotal + qty > MAX_PACK_INVENTORY) {
    return { error: 'В инвентаре не хватает места' };
  }
  const cost = qty * PACK_PRICE;
  const curCoins = Number(user.coins) || 0;
  if (curCoins < cost) {
    return { error: 'Недостаточно жетонов' };
  }
  const nextInventory = addPacksToInventory(inventory, series, qty);
  const nextPacks = packInventoryTotal(nextInventory);
  return {
    bought: qty,
    coins: curCoins - cost,
    packsCount: nextPacks,
    packInventory: nextInventory,
    operationType: 'pack_purchase'
  };
}

function sortConsumableCopiesFirst(copies, lockedRaw = []) {
  const lockedSet = new Set(Array.isArray(lockedRaw) ? lockedRaw.map(String) : []);
  return [...copies].sort((a, b) => {
    const lockA = (a?.uid != null && lockedSet.has(String(a.uid))) ? 1 : 0;
    const lockB = (b?.uid != null && lockedSet.has(String(b.uid))) ? 1 : 0;
    if (lockA !== lockB) return lockA - lockB;
    return compareCardCopiesBestFirst(b, a);
  });
}

export function craftServerCards({ user, cardIds, gameDay }) {
  if (!Array.isArray(cardIds) || cardIds.length !== 3) {
    return { error: 'Нужно выбрать 3 карты для крафта' };
  }
  const cleanIds = cardIds.map((id) => String(id || '').trim());
  const firstBase = CARD_BASE_STATS[cleanIds[0]];
  if (!firstBase) return { error: 'Неизвестная карта' };
  const fromTier = firstBase.tier;
  const fromSeries = getCardSeriesById(cleanIds[0]);
  if (!OPEN_SERIES_ORDER.includes(fromSeries)) {
    return { error: 'Крафт карт этой серии пока закрыт' };
  }
  const toTier = NEXT_TIER[fromTier];
  if (!toTier) return { error: 'Эта редкость не участвует в крафте' };
  for (const cid of cleanIds) {
    const info = CARD_BASE_STATS[cid];
    if (!info || info.tier !== fromTier || getCardSeriesById(cid) !== fromSeries) {
      return { error: 'Все 3 карты должны быть одной серии и редкости' };
    }
  }
  const cost = CRAFT_COST[fromTier] || 0;
  const curCoins = Number(user.coins) || 0;
  if (curCoins < cost) return { error: 'Недостаточно жетонов для крафта' };

  const today = gameDay || getUtcDayString(0);
  const curUsage = normalizeCraftUsage(user.craft_usage_json);
  const usedToday = curUsage.day === today ? curUsage.count : 0;
  if (usedToday >= MAX_DAILY_CRAFTS) {
    return { error: `Лимит крафта (${MAX_DAILY_CRAFTS} в день) исчерпан` };
  }

  const cards = Array.isArray(user.cards_json) ? [...user.cards_json] : [];
  const needByCard = new Map();
  for (const cid of cleanIds) needByCard.set(cid, (needByCard.get(cid) || 0) + 1);

  const consumedUids = new Set();
  for (const [cid, count] of needByCard) {
    const copies = sortConsumableCopiesFirst(cards.filter((c) => c && c.id === cid), user.duel_locked_ids_json);
    if (copies.length <= count) {
      return { error: 'Можно использовать только лишние дубликаты' };
    }
    copies.slice(0, count).forEach((c) => consumedUids.add(String(c.uid)));
  }

  const pool = ALL_DECK_ITEMS.filter((c) => c.series === fromSeries && c.tier === toTier);
  if (!pool.length) return { error: 'Нет доступных целей для крафта' };

  const remaining = cards.filter((c) => !consumedUids.has(String(c?.uid)));
  const rolled = serializeCard(rollCardModifiers(pool[secureInt(pool.length)]));
  const details = getDropDetails(rolled, remaining);
  const nextCards = [rolled, ...remaining];
  const dropEvent = buildDropEvent(rolled);

  return {
    card: rolled,
    reveal: details,
    cards: nextCards,
    coins: Math.min(999999, curCoins - cost + details.reward),
    craftUsage: { day: today, count: usedToday + 1 },
    operationType: 'craft',
    dropEvents: dropEvent ? [dropEvent] : []
  };
}

export function upgradeServerCards({ user, sourceUids, targetId, targetVariant = 'normal' }) {
  if (!Array.isArray(sourceUids) || sourceUids.length < 1 || sourceUids.length > 6) {
    return { error: 'Выбери от 1 до 6 карт для ставки' };
  }
  const tgtId = String(targetId || '').trim();
  const target = ALL_DECK_ITEMS.find((d) => d.id === tgtId);
  if (!target || !OPEN_SERIES_ORDER.includes(target.series)) {
    return { error: 'Выбранная цель недоступна' };
  }
  const variant = targetVariant === 'gold' || targetVariant === 'chrome' ? targetVariant : 'normal';
  const uidSet = new Set(sourceUids.map(String));
  if (uidSet.size !== sourceUids.length) {
    return { error: 'Дублирующиеся карты в ставке' };
  }

  const cards = Array.isArray(user.cards_json) ? [...user.cards_json] : [];
  const sourceCards = cards.filter((c) => c && uidSet.has(String(c.uid)));
  const remaining = cards.filter((c) => !uidSet.has(String(c?.uid)));
  if (sourceCards.length !== uidSet.size) {
    return { error: 'Некоторые карты не найдены в альбоме' };
  }
  if (remaining.length < 1) {
    return { error: 'В альбоме должна остаться хотя бы одна карта' };
  }

  const chance = computeUpgradeChance(sourceCards, tgtId, variant);
  if (chance < UPGRADE_MIN_CHANCE) {
    return { error: `Минимальный шанс апгрейда — ${UPGRADE_MIN_CHANCE}%` };
  }

  const isWin = secureRandom() * 100 < chance;
  const srcTotalVal = sourceCards.reduce((sum, card) => sum + getCardUpgradeValue(card), 0);
  const card = isWin ? serializeCard({
    uid: crypto.randomUUID(),
    id: target.id,
    name: target.name,
    tier: target.tier,
    variant,
    floatVal: rollCS2Float(),
    wearSeed: 1 + secureInt(999999)
  }) : null;

  const cashbackEligible = !isWin && srcTotalVal >= UPGRADE_CASHBACK_THRESHOLD;
  let cashbackCard = null;
  if (cashbackEligible) {
    const cbTier = secureRandom() < 0.22 ? 'rare' : 'common';
    const cbPool = ALL_DECK_ITEMS.filter((c) => OPEN_SERIES_ORDER.includes(c.series) && c.tier === cbTier);
    if (cbPool.length) cashbackCard = serializeCard(rollCardModifiers(cbPool[secureInt(cbPool.length)]));
  }

  const ratingGain = isWin ? Math.max(5, Math.round((100 - chance) * 0.8)) : 0;
  const nextRating = normalizeUpgradeRating((Number(user.upgrade_rating) || 0) + ratingGain);
  const nextCards = [...(card ? [card] : []), ...(cashbackCard ? [cashbackCard] : []), ...remaining];
  const dropEvent = card ? buildDropEvent(card) : null;

  return {
    isWin,
    chance,
    card,
    cashbackCard,
    ratingGain,
    upgradeRating: nextRating,
    sourceCount: sourceCards.length,
    cards: nextCards,
    operationType: 'upgrade',
    dropEvents: dropEvent ? [dropEvent] : []
  };
}

export function deleteServerCards({ user, counts }) {
  if (!Array.isArray(counts) || counts.length === 0 || counts.length > 50) {
    return { error: 'Выбери карты для удаления' };
  }
  const cards = Array.isArray(user.cards_json) ? [...user.cards_json] : [];
  const removed = new Set();
  for (const pair of counts) {
    if (!Array.isArray(pair) || pair.length !== 2) return { error: 'Неверный формат списка' };
    const cardId = String(pair[0] || '').trim();
    const count = Number(pair[1]);
    if (!Number.isInteger(count) || count < 1) return { error: 'Некорректное количество' };
    const copies = sortConsumableCopiesFirst(cards.filter((c) => c && c.id === cardId), user.duel_locked_ids_json);
    if (count > copies.length) return { error: 'Недостаточно копий для удаления' };
    copies.slice(0, count).forEach((c) => removed.add(String(c.uid)));
  }
  return {
    cards: cards.filter((c) => !removed.has(String(c?.uid))),
    operationType: 'delete_cards'
  };
}

export const COLLECTION_REWARD_TABLE = {
  s1: {
    normal: { 25: { req: 5, coins: 150, packs: 0 }, 50: { req: 9, coins: 350, packs: 1 }, 75: { req: 14, coins: 550, packs: 2 }, 100: { req: 18, coins: 1150, packs: 5 } },
    chrome: { 25: { req: 5, coins: 400, packs: 0 }, 50: { req: 9, coins: 800, packs: 2 }, 75: { req: 14, coins: 1300, packs: 4 }, 100: { req: 18, coins: 3500, packs: 12 } },
    gold:   { 25: { req: 5, coins: 800, packs: 0 }, 50: { req: 9, coins: 1600, packs: 5 }, 75: { req: 14, coins: 2800, packs: 8 }, 100: { req: 18, coins: 8000, packs: 30 } }
  },
  s2: {
    normal: { 25: { req: 2, coins: 100, packs: 0 }, 50: { req: 5, coins: 200, packs: 0 }, 75: { req: 7, coins: 300, packs: 1 }, 100: { req: 9, coins: 600, packs: 3 } },
    chrome: { 25: { req: 2, coins: 250, packs: 0 }, 50: { req: 5, coins: 500, packs: 1 }, 75: { req: 7, coins: 750, packs: 2 }, 100: { req: 9, coins: 1800, packs: 7 } },
    gold:   { 25: { req: 2, coins: 500, packs: 0 }, 50: { req: 5, coins: 1000, packs: 3 }, 75: { req: 7, coins: 1500, packs: 5 }, 100: { req: 9, coins: 4000, packs: 15 } }
  },
  s3: {
    normal: { 25: { req: 3, coins: 120, packs: 0 }, 50: { req: 6, coins: 240, packs: 0 }, 75: { req: 9, coins: 400, packs: 1 }, 100: { req: 12, coins: 800, packs: 4 } },
    chrome: { 25: { req: 3, coins: 300, packs: 0 }, 50: { req: 6, coins: 600, packs: 2 }, 75: { req: 9, coins: 900, packs: 3 }, 100: { req: 12, coins: 2400, packs: 9 } },
    gold:   { 25: { req: 3, coins: 600, packs: 0 }, 50: { req: 6, coins: 1200, packs: 4 }, 75: { req: 9, coins: 2000, packs: 6 }, 100: { req: 12, coins: 5500, packs: 20 } }
  }
};

export function claimServerCollection({ user, series, track, milestone }) {
  const s = String(series || '').trim();
  const tr = String(track || '').trim();
  const ms = Number(milestone);
  if (!OPEN_SERIES_ORDER.includes(s)) return { error: 'Эта серия пока недоступна для коллекций' };
  const reward = COLLECTION_REWARD_TABLE[s]?.[tr]?.[ms];
  if (!reward) return { error: 'Некорректная веха коллекции' };

  const key = `${s}:${tr}:${ms}`;
  const existing = Array.isArray(user.claimed_collections_json)
    ? user.claimed_collections_json.filter((x) => typeof x === 'string')
    : [];
  if (existing.includes(key)) return { error: 'Награда за эту веху уже получена' };

  // Вариант Б: считаем живой сет уникальных карт этой серии в текущем Альбоме
  const cards = Array.isArray(user.cards_json) ? user.cards_json : [];
  const matchedIds = new Set();
  for (const c of cards) {
    if (!c || !c.id || getCardSeriesById(c.id) !== s) continue;
    const v = c.variant || 'normal';
    if (tr === 'normal' || (tr === 'chrome' && v === 'chrome') || (tr === 'gold' && v === 'gold')) {
      matchedIds.add(c.id);
    }
  }
  if (matchedIds.size < reward.req) {
    return { error: `Недостаточно карт в Альбоме (${matchedIds.size}/${reward.req})` };
  }

  const nextCoins = (Number(user.coins) || 0) + reward.coins;
  const curInv = normalizePackInventory(user.pack_inventory_json, Number(user.packs_count) || 0);
  const nextInv = reward.packs > 0 ? addPacksToInventory(curInv, s, reward.packs, MAX_PACK_INVENTORY) : curInv;
  const nextPacks = packInventoryTotal(nextInv);
  const nextClaimed = [...existing, key];

  return {
    coins: nextCoins,
    packInventory: nextInv,
    packsCount: nextPacks,
    claimedCollections: nextClaimed,
    collectionReward: { key, series: s, track: tr, milestone: ms, coins: reward.coins, packs: reward.packs },
    operationType: 'collection_claim'
  };
}
