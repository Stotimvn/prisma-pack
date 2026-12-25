// Base odds and the secondary upgrade roll are shared by the game and the odds panel.
export const bonusUpgrade = { chance: 0.08, legendaryShare: 0.22 };

export function packTierWeights(pity) {
  if (pity >= 4) return { common: 0, rare: 0, epic: 0.8, legendary: 0.2 };
  const legendary = pity === 3 ? 0.08 : 0.04;
  const epic = pity === 3 ? 0.24 : 0.11;
  const rare = 0.27;
  return { common: 1 - (legendary + epic + rare), rare, epic, legendary };
}

function finalOdds(pity) {
  const base = packTierWeights(pity);
  const moved = (base.common + base.rare) * bonusUpgrade.chance;
  return {
    common: base.common * (1 - bonusUpgrade.chance),
    rare: base.rare * (1 - bonusUpgrade.chance),
    epic: base.epic + moved * (1 - bonusUpgrade.legendaryShare),
    legendary: base.legendary + moved * bonusUpgrade.legendaryShare
  };
}

export const rarityLabels = {
  common: 'Обычная', rare: 'Редкая', epic: 'Эпическая', legendary: 'Легендарная'
};

const ordinal = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });

export function renderPackControls(root) {
  root.innerHTML = `
    <div class="pk-stage"></div>
    <aside class="pk-console" id="pk-console" aria-label="Открытие паков" hidden>
      <header class="pack-series-header" id="pack-series-header">
        <span class="pack-series-kicker" id="pack-series-kicker">СЕРИЯ 02</span>
        <h1 class="pack-series-title" id="pack-series-title">СВАЛКА ИГРУШЕК</h1>
        <span class="pack-series-count" id="pack-series-count">0 паков</span>
      </header>

      <div class="pk-pity" id="pity-pill">
        <div class="pk-pity-left">
          <svg class="pk-spark-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>
          </svg>
          <span id="pk-pity-note"><strong id="pity-text">Эпик+</strong> через 5 паков</span>
        </div>
        <div class="pity-bar" id="pity-bar" role="progressbar" aria-label="Прогресс до гарантированной эпической или легендарной карты" aria-valuemin="0" aria-valuemax="5" aria-valuenow="0">
          <i class="pity-seg"></i><i class="pity-seg"></i><i class="pity-seg"></i><i class="pity-seg"></i><i class="pity-seg"></i>
        </div>
      </div>

      <div class="pk-controls">
        <div class="batch-selector" id="batch-selector" role="group" aria-label="Количество паков">
          ${[1, 2, 3, 5, 'max'].map((n) => `<button type="button" class="batch-btn" data-count="${n}" aria-pressed="${n === 1}">${n === 'max' ? 'Макс' : n}</button>`).join('')}
        </div>
        <button type="button" id="pk-open" class="pk-open">Открыть пак</button>
        <p class="hint-pill" id="main-hint" role="status"></p>
      </div>

      <section class="pk-odds" id="pk-odds" aria-label="Шансы выпадения" hidden>
        <div class="pk-odds-line">
          ${Object.entries(rarityLabels).map(([tier, label], idx) => `${idx > 0 ? '<span class="pk-odds-dot" aria-hidden="true">·</span>' : ''}<span class="pk-rarity-inline" data-tier="${tier}">${label} <strong data-odds="${tier}"></strong></span>`).join('')}
        </div>
      </section>
    </aside>`;
}

export function updatePackOdds(root, pity) {
  for (const [tier, probability] of Object.entries(finalOdds(pity))) {
    const el = root.querySelector(`[data-odds="${tier}"]`);
    if (el) el.textContent = ordinal.format(probability);
  }
}
