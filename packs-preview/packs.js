// Base odds and the secondary upgrade roll are shared by the game and the odds panel.
export const bonusUpgrade = { chance: 0.08, legendaryShare: 0.22 };

export function packTierWeights(pity) {
  if (pity >= 4) return {common: 0, rare: 0, epic: 0.8, legendary: 0.2};
  const legendary = pity === 3 ? 0.08 : 0.04;
  const epic = pity === 3 ? 0.24 : 0.11;
  const rare = 0.27;
  return {common: 1 - (legendary + epic + rare), rare, epic, legendary};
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
        <span class="pack-series-kicker" id="pack-series-kicker"></span>
        <h1 class="pack-series-title" id="pack-series-title"></h1>
        <span class="pack-series-count" id="pack-series-count"></span>
      </header>
      <div class="pk-pity" id="pity-pill">
        <div class="pk-row"><strong>Гарантия Эпик+</strong><span id="pity-text">0 / 4</span></div>
        <div class="pity-bar" id="pity-bar" role="progressbar" aria-label="Прогресс до гарантированной эпической или легендарной карты" aria-valuemin="0" aria-valuemax="4" aria-valuenow="0">
          <i class="pity-seg"></i><i class="pity-seg"></i><i class="pity-seg"></i><i class="pity-seg"></i>
        </div>
        <small id="pk-pity-note"></small>
      </div>
      <div class="pk-controls">
        <div class="pk-row"><strong>Количество паков</strong></div>
        <div class="batch-selector" id="batch-selector" role="group" aria-label="Количество паков">
          ${[1, 2, 3, 5, 'max'].map((n) => `<button type="button" class="batch-btn" data-count="${n}" aria-pressed="${n === 1}">${n === 'max' ? 'Макс' : '×' + n}</button>`).join('')}
        </div>
        <button type="button" id="pk-open" class="pk-open">Открыть пак</button>
        <p class="hint-pill" id="main-hint" role="status"></p>
      </div>
    <section class="pk-odds" id="pk-odds" aria-label="Содержимое пака" hidden>
      <h2>Шансы следующего пака</h2>
      <div class="pk-odds-grid">
        ${Object.entries(rarityLabels).map(([tier, label]) => `<div class="pk-rarity" data-tier="${tier}"><i aria-hidden="true"></i><strong data-odds="${tier}"></strong><small>${label}</small></div>`).join('')}
      </div>
    </section>
    </aside>`;
}

export function updatePackOdds(root, pity) {
  for (const [tier, probability] of Object.entries(finalOdds(pity))) {
    root.querySelector(`[data-odds="${tier}"]`).textContent = ordinal.format(probability);
  }
}
