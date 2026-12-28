import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

let _sql = null;
let _schemaReady = false;
let _schemaPromise = null;

export function getSql() {
  if (!_sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL is not configured');
    _sql = neon(url);
  }
  return _sql;
}

export async function ensureSchema() {
  if (_schemaReady) return;
  if (_schemaPromise) return _schemaPromise;
  _schemaPromise = (async () => {
    const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '🦊',
      password_hash TEXT NOT NULL,
      recovery_code_hash TEXT NOT NULL,
      coins INTEGER NOT NULL DEFAULT 0,
      packs_count INTEGER NOT NULL DEFAULT 3,
      cards_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS friendships (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'accepted',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, friend_id)
    )
  `;
  await sql`
    ALTER TABLE friendships ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'accepted'
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS showcase_json JSONB NOT NULL DEFAULT '[]'::jsonb
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_streak INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_daily_claim TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_gift_date TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS gift_history_json JSONB NOT NULL DEFAULT '[]'::jsonb
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_count INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS duel_cooldowns_json JSONB NOT NULL DEFAULT '{}'::jsonb
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS packs_refill_at TIMESTAMPTZ DEFAULT NULL
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS duel_locked_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS total_opened INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS progress_version INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS pity_count INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_progress_operation TEXT
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS upgrade_rating INTEGER NOT NULL DEFAULT 0,
                      ADD COLUMN IF NOT EXISTS craft_usage_json JSONB NOT NULL DEFAULT '{}'::jsonb
  `;
  await sql`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS pack_inventory_json JSONB NOT NULL DEFAULT '{}'::jsonb
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS drop_events (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL,
      card_name TEXT NOT NULL,
      tier TEXT NOT NULL,
      variant TEXT NOT NULL DEFAULT 'normal',
      float_val DOUBLE PRECISION DEFAULT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS duels (
      id SERIAL PRIMARY KEY,
      p1_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      p2_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      round_number INTEGER NOT NULL DEFAULT 1,
      modifier TEXT NOT NULL DEFAULT 'classic',
      p1_score INTEGER NOT NULL DEFAULT 0,
      p2_score INTEGER NOT NULL DEFAULT 0,
      p1_card_uid TEXT DEFAULT NULL,
      p2_card_uid TEXT DEFAULT NULL,
      p1_card_json JSONB DEFAULT NULL,
      p2_card_json JSONB DEFAULT NULL,
      p1_power INTEGER DEFAULT NULL,
      p2_power INTEGER DEFAULT NULL,
      winner_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
      result_note TEXT DEFAULT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_duels_p1_status ON duels (p1_id, status)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_duels_p2_status ON duels (p2_id, status)
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p1_cooldown_uid TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p2_cooldown_uid TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS round_started_at TIMESTAMPTZ DEFAULT NOW()
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p1_hand_json JSONB DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p2_hand_json JSONB DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS format TEXT NOT NULL DEFAULT 'classic_v1'
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS phase TEXT NOT NULL DEFAULT 'round'
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS is_match_over BOOLEAN NOT NULL DEFAULT FALSE
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p1_stake_uid TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p2_stake_uid TEXT DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p1_stake_json JSONB DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS p2_stake_json JSONB DEFAULT NULL
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS stake_transferred BOOLEAN NOT NULL DEFAULT FALSE
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS consecutive_draws INTEGER NOT NULL DEFAULT 0
  `;
  await sql`
    ALTER TABLE duels ADD COLUMN IF NOT EXISTS match_winner_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications (user_id, is_read, created_at DESC)
  `;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_coin_reason TEXT`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_progress_result_json JSONB DEFAULT NULL`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS claimed_collections_json JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`
    CREATE TABLE IF NOT EXISTS coin_history (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      balance_before INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reason TEXT NOT NULL,
      operation_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_coin_history_user_time ON coin_history (user_id, id DESC)`;
  await sql`
    CREATE OR REPLACE FUNCTION record_coin_change() RETURNS trigger AS $$
    DECLARE
      effective_reason TEXT;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.coins <> 0 THEN
          INSERT INTO coin_history (user_id, delta, balance_before, balance_after, reason, operation_id)
          VALUES (NEW.id, NEW.coins, 0, NEW.coins, COALESCE(NEW.last_coin_reason, 'registration'), NEW.last_progress_operation);
        END IF;
      ELSIF NEW.coins IS DISTINCT FROM OLD.coins THEN
        effective_reason := CASE
          WHEN NEW.last_coin_reason IS NOT NULL AND (
            NEW.last_coin_reason IS DISTINCT FROM OLD.last_coin_reason
            OR NEW.last_progress_operation IS DISTINCT FROM OLD.last_progress_operation
            OR NEW.progress_version IS DISTINCT FROM OLD.progress_version
          )
            THEN NEW.last_coin_reason
          ELSE NULL
        END;
        INSERT INTO coin_history (user_id, delta, balance_before, balance_after, reason, operation_id)
        VALUES (NEW.id, NEW.coins - OLD.coins, OLD.coins, NEW.coins,
          COALESCE(effective_reason,
            CASE WHEN NEW.packs_count > OLD.packs_count THEN 'pack_purchase_or_reward'
                 WHEN NEW.cards_json IS DISTINCT FROM OLD.cards_json THEN 'cards_changed'
                 ELSE 'other' END), NEW.last_progress_operation);
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `;
  await sql`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_coin_history') THEN
        CREATE TRIGGER trg_coin_history AFTER INSERT OR UPDATE OF coins ON users
          FOR EACH ROW EXECUTE FUNCTION record_coin_change();
      END IF;
    END $$
  `;
  await Promise.all([
    sql`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id)`,
    sql`CREATE INDEX IF NOT EXISTS idx_friendships_friend_status ON friendships (friend_id, status)`,
    sql`CREATE INDEX IF NOT EXISTS idx_duels_status_updated ON duels (status, updated_at DESC)`
  ]);
  _schemaReady = true;
  })().catch((err) => {
    _schemaPromise = null;
    throw err;
  });
  return _schemaPromise;
}

export const CARD_BASE_STATS = {
  '#001': { vibe: 70, tier: 'common', name: 'Поносный Эспрессо' },
  '#002': { vibe: 85, tier: 'common', name: 'Зажёванная Хрень' },
  '#003': { vibe: 125, tier: 'rare', name: 'Жаба под Солями' },
  '#004': { vibe: 135, tier: 'rare', name: 'Спутник Душнилы' },
  '#005': { vibe: 210, tier: 'epic', name: 'Кот-Обосрыш' },
  '#006': { vibe: 225, tier: 'epic', name: 'Компас Зашквара' },
  '#007': { vibe: 330, tier: 'legendary', name: 'Дракон Пердёж' },
  '#008': { vibe: 360, tier: 'legendary', name: 'Анальная Призма' },
  '#009': { vibe: 345, tier: 'legendary', name: 'Подъездный Фурри' },
  '#010': { vibe: 240, tier: 'epic', name: 'Чёрт с Перегаром' },
  '#011': { vibe: 140, tier: 'rare', name: 'Облизун в Носках' },
  '#012': { vibe: 145, tier: 'rare', name: 'Пьяный Электрик' },
  '#013': { vibe: 150, tier: 'rare', name: 'Кладбищенский Движ' },
  '#014': { vibe: 255, tier: 'epic', name: 'Шея-Монстр 3000' },
  '#015': { vibe: 155, tier: 'rare', name: 'Скуф в Лифчике' },
  '#016': { vibe: 265, tier: 'epic', name: 'Бульбулятор-Мастер' },
  '#017': { vibe: 160, tier: 'rare', name: 'Скрытый Дрочер' },
  '#018': { vibe: 165, tier: 'rare', name: 'Кот и Кринж-Тапки' },
  '#019': { vibe: 150, tier: 'rare', name: 'Кабанэло под Ёлкой' },
  '#020': { vibe: 155, tier: 'rare', name: 'Снегурочка с Усами' },
  '#021': { vibe: 145, tier: 'rare', name: 'Олень и Резиновая' },
  '#022': { vibe: 350, tier: 'legendary', name: 'Пьяный Пиро-Санта' },
  '#023': { vibe: 80, tier: 'common', name: 'Олень-Стример 2007' },
  '#024': { vibe: 340, tier: 'legendary', name: 'Тварь из Подарка' },
  '#025': { vibe: 235, tier: 'epic', name: 'Гном-Скуф с Айфоном' },
  '#026': { vibe: 160, tier: 'rare', name: 'Тост за Обнуление' },
  '#027': { vibe: 250, tier: 'epic', name: 'Мешок в Ахуе' },
  '#028': { vibe: 350, tier: 'legendary', name: 'Жёлтый Снег Детектив' },
  '#029': { vibe: 85, tier: 'common', name: 'Водяной из Сугроба' },
  '#030': { vibe: 360, tier: 'legendary', name: 'Батюшка с Вантузом' },
  '#031': { vibe: 155, tier: 'rare', name: 'Очко в -45°C' },
  '#032': { vibe: 80, tier: 'common', name: 'Винда в Очках' },
  '#033': { vibe: 165, tier: 'rare', name: 'Секс-Инструктор Мороза' },
  '#034': { vibe: 75, tier: 'common', name: 'Зато Не Жарко' },
  '#035': { vibe: 150, tier: 'rare', name: 'Кружка-Сожительница' },
  '#036': { vibe: 160, tier: 'rare', name: 'Орущий в Замёрзший Микро' },
  '#037': { vibe: 240, tier: 'epic', name: 'Ждун Сортирной Маршрутки' },
  '#038': { vibe: 170, tier: 'rare', name: 'Хранитель Рулона' },
  '#039': { vibe: 255, tier: 'epic', name: 'Отмороженный Дед Инсайд' }
};

export const DUEL_MODIFIERS = [
  { id: 'classic', title: 'Обычный', desc: 'Побеждает большая Сила' },
  { id: 'inverse', title: 'Наоборот', desc: 'Побеждает меньшая Сила' },
  { id: 'bling', title: 'Понты дороже', desc: 'Хром +100, Золото +180 к Силе' },
  { id: 'underdog', title: 'Слабая бьёт сильную', desc: 'При разнице редкости 2+ побеждает менее редкая карта' }
];

export function pickRandomDuelModifier() {
  const weights = [
    { id: 'classic', w: 46 },
    { id: 'inverse', w: 20 },
    { id: 'bling', w: 16 },
    { id: 'underdog', w: 18 }
  ];
  const total = weights.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const item of weights) {
    r -= item.w;
    if (r <= 0) return item.id;
  }
  return 'classic';
}

const TIER_LEVEL = { common: 0, rare: 1, epic: 2, legendary: 3 };

export function computeCardBasePower(card, modifier = 'classic') {
  const base = CARD_BASE_STATS[card?.id] || { vibe: 100, tier: card?.tier || 'common' };
  const variant = card?.variant || 'normal';
  const varBonus = modifier === 'bling'
    ? (variant === 'gold' ? 180 : (variant === 'chrome' ? 100 : 0))
    : (variant === 'gold' ? 125 : (variant === 'chrome' ? 65 : 0));
  return {
    power: base.vibe + varBonus,
    tierLevel: TIER_LEVEL[base.tier] ?? 0
  };
}

export function resolveDuelRound(p1Card, p2Card, modifier = 'classic') {
  const a = computeCardBasePower(p1Card, modifier);
  const b = computeCardBasePower(p2Card, modifier);
  const p1Power = a.power;
  const p2Power = b.power;

  let outcome = 0; // 1 = p1 wins, 2 = p2 wins, 0 = draw
  let note = '';

  if (modifier === 'underdog') {
    if (b.tierLevel - a.tierLevel >= 2) {
      outcome = 1;
      note = 'Слабая бьёт сильную!';
    } else if (a.tierLevel - b.tierLevel >= 2) {
      outcome = 2;
      note = 'Слабая бьёт сильную!';
    } else if (p1Power === p2Power) {
      outcome = 0;
      note = 'Равная Сила, ничья';
    } else if (p1Power > p2Power) {
      outcome = 1;
      note = `${p1Power} против ${p2Power}`;
    } else {
      outcome = 2;
      note = `${p2Power} против ${p1Power}`;
    }
  } else if (modifier === 'inverse') {
    if (p1Power === p2Power) {
      outcome = 0;
      note = 'Равная Сила, ничья';
    } else if (p1Power < p2Power) {
      outcome = 1;
      note = `Наоборот: ${p1Power} бьёт ${p2Power}`;
    } else {
      outcome = 2;
      note = `Наоборот: ${p2Power} бьёт ${p1Power}`;
    }
  } else {
    if (p1Power === p2Power) {
      outcome = 0;
      note = 'Равная Сила, ничья';
    } else if (p1Power > p2Power) {
      outcome = 1;
      note = `${p1Power} против ${p2Power}`;
    } else {
      outcome = 2;
      note = `${p2Power} против ${p1Power}`;
    }
  }

  return { p1Power, p2Power, outcome, note };
}

export function filterUnlockedDuelCards(cards, lockedIds = []) {
  const allValid = (Array.isArray(cards) ? cards : []).filter((c) => c && c.uid != null);
  const lockedSet = new Set(Array.isArray(lockedIds) ? lockedIds.map(String) : []);
  return lockedSet.size > 0
    ? allValid.filter((c) => !lockedSet.has(String(c.uid)) && !lockedSet.has(String(c.id)))
    : allValid;
}

export function dealBalancedDuelHand(cards, targetPower = 600, handSize = 3, lockedIds = []) {
  const valid = filterUnlockedDuelCards(cards, lockedIds);
  if (valid.length <= handSize) {
    const copy = [...valid].sort(() => Math.random() - 0.5);
    const total = copy.reduce((acc, c) => acc + computeCardBasePower(c, 'classic').power, 0);
    return { hand: copy, totalPower: total };
  }

  let bestHand = null;
  let bestDiff = Infinity;
  let bestSum = 0;

  for (let attempt = 0; attempt < 90; attempt++) {
    const pool = [...valid];
    const picked = [];
    let sum = 0;
    for (let k = 0; k < handSize; k++) {
      const idx = Math.floor(Math.random() * pool.length);
      const [c] = pool.splice(idx, 1);
      picked.push(c);
      sum += computeCardBasePower(c, 'classic').power;
    }
    const diff = Math.abs(sum - targetPower);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestHand = picked;
      bestSum = sum;
      if (diff <= 15) break;
    }
  }
  return { hand: bestHand || valid.slice(0, handSize), totalPower: bestSum };
}

export function getUtcDayString(offsetDays = 0, tzOffsetMin = 0) {
  const safeTz = Number.isFinite(Number(tzOffsetMin))
    ? Math.max(-840, Math.min(840, Math.round(Number(tzOffsetMin))))
    : 0;
  // Игровой день обновляется ровно в 07:00 утра по времени игрока
  const shiftedMs = Date.now() - safeTz * 60000 - 7 * 3600000 + offsetDays * 86400000;
  return new Date(shiftedMs).toISOString().slice(0, 10);
}

// Игровой день для ежедневной награды определяется на сервере по IP-таймзоне
// Vercel, а не по времени из тела запроса. Так нельзя переключать день,
// подставляя другой tzOffsetMin.
export function getRequestGameDayString(req, offsetDays = 0) {
  let timeZone = 'UTC';
  const headerTz = req?.headers?.['x-vercel-ip-timezone'];
  if (typeof headerTz === 'string' && headerTz.trim()) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: headerTz }).format();
      timeZone = headerTz.trim();
    } catch {
      timeZone = 'UTC';
    }
  }

  const shiftedMs = Date.now() - 7 * 3600000 + offsetDays * 86400000;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(shiftedMs);
  } catch {
    return new Date(shiftedMs).toISOString().slice(0, 10);
  }
}

export const DAILY_REWARDS = [
  { day: 1, packs: 1, coins: 0, label: '+1 пак' },
  { day: 2, packs: 0, coins: 40, label: '+40 монет' },
  { day: 3, packs: 2, coins: 0, label: '+2 пака' },
  { day: 4, packs: 0, coins: 60, label: '+60 монет' },
  { day: 5, packs: 2, coins: 0, label: '+2 пака' },
  { day: 6, packs: 0, coins: 80, label: '+80 монет' },
  { day: 7, packs: 1, coins: 0, guaranteeEpic: true, label: 'Гарант Эпик+' }
];

export function computeCollectionScore(cards) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return { score: 0, uniqueCards: 0, chromeCount: 0, goldCount: 0, legendaryCount: 0 };
  }
  const tierBase = { common: 10, rare: 25, epic: 60, legendary: 150 };
  const byId = new Map();
  let chromeCount = 0;
  let goldCount = 0;
  let legendaryCount = 0;

  for (const c of cards) {
    if (!c || !c.id) continue;
    if (c.variant === 'chrome') chromeCount++;
    if (c.variant === 'gold') goldCount++;
    if (c.tier === 'legendary') legendaryCount++;
    const prev = byId.get(c.id);
    const vRank = c.variant === 'gold' ? 2 : (c.variant === 'chrome' ? 1 : 0);
    const fl = typeof c.floatVal === 'number' ? c.floatVal : 0.5;
    if (!prev) {
      byId.set(c.id, { tier: c.tier || 'common', bestVariant: vRank, bestFloat: fl });
    } else {
      if (vRank > prev.bestVariant) prev.bestVariant = vRank;
      if (fl < prev.bestFloat) prev.bestFloat = fl;
    }
  }

  let score = 0;
  byId.forEach((info) => {
    score += tierBase[info.tier] || 10;
    if (info.bestVariant === 1) score += 45;
    else if (info.bestVariant === 2) score += 140;
    if (info.bestFloat <= 0.05) score += 35;
  });
  // Небольшой бонус за общий объём, чтобы не ломать рейтинг спамом обычных карт
  score += Math.min(200, cards.length * 2);

  return {
    score,
    uniqueCards: byId.size,
    chromeCount,
    goldCount,
    legendaryCount
  };
}

export function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(secret, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateRecoveryCode() {
  const part = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `PRISMA-${part()}-${part()}-${part()}`;
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  raw.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

export function setSessionCookie(res, token, req) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  const parts = [
    `prisma_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=2592000'
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res, req) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  const parts = [
    'prisma_session=',
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function createSession(userId, res, req) {
  const sql = getSql();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  await sql`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (${tokenHash}, ${userId}, NOW() + INTERVAL '30 days')
  `;
  if (Math.random() < 0.05) {
    sql`DELETE FROM sessions WHERE expires_at <= NOW()`.catch(() => {});
  }
  setSessionCookie(res, token, req);
  return token;
}

const _rateBuckets = new Map();
export function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return String(req?.socket?.remoteAddress || 'unknown');
}

export function checkRateLimit(key, maxHits = 20, windowMs = 60000) {
  const now = Date.now();
  let bucket = _rateBuckets.get(key);
  if (!bucket) {
    bucket = [];
    _rateBuckets.set(key, bucket);
  }
  const cutoff = now - windowMs;
  while (bucket.length && bucket[0] <= cutoff) bucket.shift();
  if (bucket.length >= maxHits) return false;
  bucket.push(now);
  if (_rateBuckets.size > 2000) {
    for (const [k, arr] of _rateBuckets) {
      if (!arr.length || arr[arr.length - 1] <= cutoff) _rateBuckets.delete(k);
    }
  }
  return true;
}

export function isAdminUser(user) {
  if (!user) return false;
  if (user.is_admin === true) return true;
  if (process.env.ADMIN_USER_ID && Number(user.id) === Number(process.env.ADMIN_USER_ID)) return true;
  return user.username === 'bigbass';
}

export const FREE_PACK_STACK_MAX = 3;
export const FREE_PACK_INTERVAL_MS = 10 * 60 * 1000;
export const FREE_TIMER_SERIES = 's2';
export const PACK_SERIES_IDS = ['s1', 's2', 's3'];

export function normalizePityCount(value) {
  return Math.max(0, Math.min(4, Math.floor(Number(value) || 0)));
}

export function normalizeCraftUsage(value) {
  if (typeof value?.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) return {};
  return { day: value.day, count: Math.max(0, Math.min(10, Math.floor(Number(value.count) || 0))) };
}

export function normalizeUpgradeRating(value) {
  return Math.max(0, Math.min(2147483647, Math.floor(Number(value) || 0)));
}

export function normalizePackInventory(raw, fallbackTotal = 0, maxTotal = 999) {
  const out = {};
  PACK_SERIES_IDS.forEach((id) => { out[id] = 0; });
  let src = raw;
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch { src = null; }
  }
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    PACK_SERIES_IDS.forEach((id) => {
      out[id] = Math.max(0, Math.min(999, Math.floor(Number(src[id]) || 0)));
    });
  }
  let total = packInventoryTotal(out);
  if (total === 0 && Number(fallbackTotal) > 0) {
    out[FREE_TIMER_SERIES] = Math.max(0, Math.min(999, Math.floor(Number(fallbackTotal) || 0)));
    total = packInventoryTotal(out);
  }
  for (const id of [...PACK_SERIES_IDS].reverse()) {
    if (total <= maxTotal) break;
    const cut = Math.min(out[id], total - maxTotal);
    out[id] -= cut;
    total -= cut;
  }
  return out;
}

export function packInventoryTotal(inv) {
  return PACK_SERIES_IDS.reduce((sum, id) => sum + (Number(inv?.[id]) || 0), 0);
}

export function addPacksToInventory(inv, series, count) {
  const out = normalizePackInventory(inv, 0);
  const id = PACK_SERIES_IDS.includes(series) ? series : FREE_TIMER_SERIES;
  const total = packInventoryTotal(out);
  const add = Math.min(Math.max(0, Math.floor(Number(count) || 0)), Math.max(0, 999 - total));
  out[id] += add;
  return out;
}

let _globalOpenedCache = { value: 0, at: 0 };

export function invalidateGlobalOpenedPacks(newValue = null) {
  if (typeof newValue === 'number' && Number.isFinite(newValue)) {
    _globalOpenedCache = { value: newValue, at: Date.now() };
  } else {
    _globalOpenedCache.at = 0;
  }
}

export async function getGlobalOpenedPacks(sql) {
  if (_globalOpenedCache.at && Date.now() - _globalOpenedCache.at < 5000) {
    return _globalOpenedCache.value;
  }
  try {
    const rows = await sql`
      SELECT COALESCE(SUM(GREATEST(total_opened, jsonb_array_length(cards_json))), 0)::int AS total
      FROM users
    `;
    const val = Number(rows[0]?.total) || 0;
    _globalOpenedCache = { value: val, at: Date.now() };
    return val;
  } catch {
    return _globalOpenedCache.value || 0;
  }
}

export async function getAuthUser(req, retryRefill = true) {
  await ensureSchema();
  const cookies = parseCookies(req);
  const token = cookies.prisma_session;
  if (!token) return null;
  const sql = getSql();
  const tokenHash = hashToken(token);
  const rows = await sql`
    SELECT u.id, u.username, u.nickname, u.avatar, u.coins, u.packs_count, u.pack_inventory_json, u.cards_json,
           u.showcase_json, u.daily_streak, u.last_daily_claim, u.last_gift_date, u.gift_history_json,
           u.referral_count, u.duel_cooldowns_json, u.duel_locked_ids_json, u.total_opened,
           u.packs_refill_at, u.progress_version, u.pity_count, u.last_progress_operation,
           u.last_progress_result_json, u.upgrade_rating, u.craft_usage_json, u.claimed_collections_json, u.is_admin, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash} AND s.expires_at > NOW()
    LIMIT 1
  `;
  const u = rows[0] || null;
  if (!u) return null;

  // Серверное накопление бесплатных паков в оффлайне (до 3 штук, +1 каждые 10 мин)
  // Выполняем только на GET-запросах, чтобы не ломать progress_version на мутирующих POST-запросах
  let packInventory = normalizePackInventory(u.pack_inventory_json, Number(u.packs_count) || 0);
  let curPacks = packInventoryTotal(packInventory);
  u.packs_count = curPacks;
  u.pack_inventory_json = packInventory;
  if (req.method === 'GET' && curPacks < FREE_PACK_STACK_MAX) {
    const now = Date.now();
    const anchorMs = u.packs_refill_at ? new Date(u.packs_refill_at).getTime() : 0;
    if (!anchorMs || anchorMs > now) {
      const iso = new Date(now).toISOString();
      await sql`
        UPDATE users SET packs_refill_at = ${iso}
        WHERE id = ${u.id}
          AND progress_version = ${u.progress_version}
          AND packs_refill_at IS NOT DISTINCT FROM ${u.packs_refill_at}::timestamptz
      `;
      u.packs_refill_at = iso;
    } else {
      const elapsed = now - anchorMs;
      if (elapsed >= FREE_PACK_INTERVAL_MS) {
        const earned = Math.min(FREE_PACK_STACK_MAX - curPacks, Math.floor(elapsed / FREE_PACK_INTERVAL_MS));
        packInventory = addPacksToInventory(packInventory, FREE_TIMER_SERIES, earned);
        curPacks = packInventoryTotal(packInventory);
        const nextPacks = curPacks;
        const nextRefillIso = nextPacks >= FREE_PACK_STACK_MAX
          ? null
          : new Date(anchorMs + earned * FREE_PACK_INTERVAL_MS).toISOString();
        const [refilled] = await sql`
          UPDATE users
          SET packs_count = ${nextPacks},
              pack_inventory_json = ${JSON.stringify(packInventory)}::jsonb,
              packs_refill_at = ${nextRefillIso},
              progress_version = progress_version + 1
          WHERE id = ${u.id}
            AND progress_version = ${u.progress_version}
            AND packs_refill_at = ${u.packs_refill_at}
          RETURNING progress_version
        `;
        if (!refilled && retryRefill) return getAuthUser(req, false);
        if (refilled) {
          u.packs_count = nextPacks;
          u.pack_inventory_json = packInventory;
          u.packs_refill_at = nextRefillIso;
          u.progress_version = refilled.progress_version;
        }
      }
    }
  } else if (req.method === 'GET' && u.packs_refill_at) {
    await sql`
      UPDATE users SET packs_refill_at = NULL
      WHERE id = ${u.id}
        AND progress_version = ${u.progress_version}
        AND packs_refill_at = ${u.packs_refill_at}
    `;
    u.packs_refill_at = null;
  }

  return u;
}

export async function getAuthUserLight(req) {
  await ensureSchema();
  const cookies = parseCookies(req);
  const token = cookies.prisma_session;
  if (!token) return null;
  const sql = getSql();
  const tokenHash = hashToken(token);
  const rows = await sql`
    SELECT u.id, u.username, u.nickname
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash} AND s.expires_at > NOW()
    LIMIT 1
  `;
  return rows[0] || null;
}

export const GIFT_LIMIT_COUNT = 5;
export const GIFT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export function getActiveDuelCooldowns(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const now = Date.now();
  const out = {};
  for (const [uid, exp] of Object.entries(raw)) {
    const ts = Number(exp);
    if (Number.isFinite(ts) && ts > now) out[String(uid)] = ts;
  }
  return out;
}

export function getActiveGiftTimestamps(rawHistory) {
  const cutoff = Date.now() - GIFT_WINDOW_MS;
  const arr = Array.isArray(rawHistory) ? rawHistory : [];
  return arr
    .map((x) => Number(x))
    .filter((ts) => Number.isFinite(ts) && ts > cutoff)
    .sort((a, b) => a - b);
}

export function extractCollectionBadges(claimedJson) {
  const list = Array.isArray(claimedJson) ? claimedJson : [];
  const gold = [];
  const chrome = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const m = raw.match(/^(s[123]):(gold|chrome):100$/);
    if (!m) continue;
    if (m[2] === 'gold' && !gold.includes(m[1])) gold.push(m[1]);
    if (m[2] === 'chrome' && !chrome.includes(m[1])) chrome.push(m[1]);
  }
  return { gold, chrome };
}

export function sanitizeUser(u) {
  const activeGifts = getActiveGiftTimestamps(u.gift_history_json);
  const giftsRemaining = Math.max(0, GIFT_LIMIT_COUNT - activeGifts.length);
  const nextGiftAt = activeGifts.length >= GIFT_LIMIT_COUNT ? activeGifts[0] + GIFT_WINDOW_MS : null;
  const packInventory = normalizePackInventory(u.pack_inventory_json, Number(u.packs_count) || 0);
  const packsCount = packInventoryTotal(packInventory);
  const claimedCollections = Array.isArray(u.claimed_collections_json)
    ? u.claimed_collections_json.filter((x) => typeof x === 'string')
    : [];
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    avatar: u.avatar,
    coins: u.coins,
    packsCount,
    packInventory,
    cards: Array.isArray(u.cards_json) ? u.cards_json : [],
    showcase: Array.isArray(u.showcase_json) ? u.showcase_json.slice(0, 3) : [],
    dailyStreak: Number(u.daily_streak) || 0,
    lastDailyClaim: u.last_daily_claim || null,
    lastGiftDate: u.last_gift_date || null,
    giftsUsed: activeGifts.length,
    giftsLimit: GIFT_LIMIT_COUNT,
    giftsRemaining,
    nextGiftAt,
    referralCount: Number(u.referral_count) || 0,
    duelCooldowns: getActiveDuelCooldowns(u.duel_cooldowns_json),
    duelLockedIds: Array.isArray(u.duel_locked_ids_json) ? u.duel_locked_ids_json.filter((x) => typeof x === 'string') : [],
    totalOpened: Math.max(Number(u.total_opened) || 0, Array.isArray(u.cards_json) ? u.cards_json.length : 0),
    packsRefillAt: u.packs_refill_at ? new Date(u.packs_refill_at).getTime() : null,
    progressVersion: Number(u.progress_version) || 0,
    ...(u.pity_count !== undefined && { pityCount: normalizePityCount(u.pity_count) }),
    ...(u.upgrade_rating !== undefined && { upgradeRating: normalizeUpgradeRating(u.upgrade_rating) }),
    ...(u.craft_usage_json !== undefined && { craftUsage: normalizeCraftUsage(u.craft_usage_json) }),
    claimedCollections,
    collectionBadges: extractCollectionBadges(claimedCollections),
    createdAt: u.created_at
  };
}

export function validateAvatar(avatar) {
  if (typeof avatar !== 'string' || !avatar.trim()) return null;
  const trimmed = avatar.trim();
  if (trimmed.startsWith('data:image/')) {
    // Ограничиваем размер загруженной картинки (до ~160 KB в base64)
    if (trimmed.length > 220000) return null;
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return null;
    return trimmed;
  }
  if (trimmed.length <= 8) return trimmed;
  return null;
}

export function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    if (Buffer.byteLength(JSON.stringify(req.body)) > 500000) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      return Promise.reject(err);
    }
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let data = '';
    let aborted = false;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (aborted) return;
      data += chunk;
      if (data.length > 500000) {
        aborted = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        req.destroy();
        reject(err);
      }
    });
    req.on('end', () => {
      if (aborted) return;
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        const err = new Error('Invalid JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export async function createNotification(sql, { userId, actorId = null, type, title, body = '', meta = {} }) {
  if (!userId || !type || !title) return;
  try {
    await sql`
      INSERT INTO notifications (user_id, actor_id, type, title, body, meta_json)
      VALUES (${userId}, ${actorId}, ${String(type)}, ${String(title)}, ${String(body || '')}, ${JSON.stringify(meta || {})}::jsonb)
    `;
  } catch (err) {
    console.error('createNotification error:', err);
  }
}
