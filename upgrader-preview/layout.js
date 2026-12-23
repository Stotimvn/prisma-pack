import { upgradeCopy as copy } from './copy.js?v=ux-playtest';

export function renderUpgradeLayout(root) {
  root.innerHTML = `
<div class="upgrade-shell up-preview">
      <header class="up-preview-head">
        <div><h1>${copy.title}</h1><p>${copy.subtitle}</p></div>
        <div class="upgrade-top-meta">
          <span class="upgrade-pill" id="upgrade-rating-pill">Рейтинг: 0</span>
          <button type="button" class="up-preview-help" id="up-preview-help">${copy.help}</button>
        </div>
      </header>

      <div class="upgrade-arena">
        <div class="upg-showcase-card" id="upg-source-card">
          <button type="button" class="upg-clear-btn" id="upg-source-clear" aria-label="Убрать все карты" title="Убрать все карты">×</button>
          <div class="up-preview-panel-head">
            <div><h2 id="upgrade-source-name">${copy.source}</h2><p>${copy.sourceHint}</p></div>
            <span class="upgrade-pill gold-val" id="upgrade-source-val"></span>
          </div>
          <div class="up-preview-stake" id="upgrade-source-slot"></div>
        </div>

        <div class="upg-center-col" id="upg-summary" tabindex="-1" aria-label="Шанс и запуск апгрейда">
          <div class="upgrade-wheel-wrap">
            <span class="upgrade-wheel-100">100%</span>
            <svg class="upgrade-wheel-svg" viewBox="0 0 240 240">
              <defs>
                <linearGradient id="upgGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#fde047" />
                  <stop offset="55%" stop-color="#f59e0b" />
                  <stop offset="100%" stop-color="#ea580c" />
                </linearGradient>
              </defs>
              <circle class="upgrade-wheel-outer-ticks" cx="120" cy="120" r="108"></circle>
              <path class="upgrade-wheel-arc-outer" id="upgrade-wheel-arc-outer-left" d="M120 228 A108 108 0 0 1 120 12" />
              <path class="upgrade-wheel-arc-outer" id="upgrade-wheel-arc-outer-right" d="M120 228 A108 108 0 0 0 120 12" />
              <circle class="upgrade-wheel-track" cx="120" cy="120" r="88"></circle>
              <path class="upgrade-wheel-arc" id="upgrade-wheel-arc-left" d="M120 208 A88 88 0 0 1 120 32" />
              <path class="upgrade-wheel-arc" id="upgrade-wheel-arc-right" d="M120 208 A88 88 0 0 0 120 32" />
            </svg>
            <div class="upgrade-wheel-needle-ring" id="upgrade-wheel-needle">
              <div class="upgrade-wheel-needle"></div>
            </div>
            <div class="upgrade-wheel-center">
              <svg class="upgrade-wheel-chevron" viewBox="0 0 24 24" fill="currentColor"><path d="M12 4l8 8h-5v8H9v-8H4l8-8z"/></svg>
              <div class="upgrade-chance-val" id="upgrade-chance-val">0%</div>
              <div class="upgrade-chance-sub" id="upgrade-chance-sub">${copy.actualChance}</div>
            </div>
            <button type="button" class="upgrade-cashback-btn" id="upgrade-cashback-btn" hidden>Забрать кэшбэк</button>
          </div>

          <button type="button" class="upgrade-cta-btn" id="upgrade-go-btn" disabled>Выбери карты и цель</button>
          <div class="upgrade-result-banner" id="upgrade-result-banner" role="status"></div>
        </div>

        <div class="upg-showcase-card" id="upg-target-card">
          <button type="button" class="upg-clear-btn" id="upg-target-clear" aria-label="Убрать цель" title="Убрать цель">×</button>
          <div class="up-preview-goal">
            <div class="upgrade-slot-meta">
              <h2>${copy.target}</h2><p>${copy.targetHint}</p>
              <div class="upgrade-slot-name" id="upgrade-target-name"></div>
              <div class="upgrade-slot-val" id="upgrade-target-val"></div>
            </div>
            <div class="upgrade-slot-box" id="upgrade-target-slot"></div>
            <button type="button" class="up-preview-help up-change-target" data-up-jump="targets">Сменить цель</button>
          </div>
        </div>
      </div>

      <details class="up-settings"><summary>Настройки ставки</summary><div class="upgrade-coins-box">
            <div class="upgrade-coins-row">
              <span>${copy.extraCoins}</span>
              <span id="upgrade-coins-val">+0</span>
            </div>
            <div class="upgrade-coins-track-row">
              <button type="button" class="up-preview-step" data-coin-step="-1" aria-label="Уменьшить ставку">−</button>
              <input type="range" class="upgrade-coins-slider" id="upgrade-coins-slider" aria-label="Дополнительные жетоны" min="0" max="0" step="10" value="0" />
              <button type="button" class="up-preview-step" data-coin-step="1" aria-label="Увеличить ставку">+</button>
            </div>
          </div><div class="upg-presets-row" id="upg-presets-row">
            <label for="upg-chance-slider">${copy.desiredChance} <strong id="upg-chance-choice">35%</strong></label>
            <input id="upg-chance-slider" type="range" min="1" max="80" value="35" aria-describedby="upg-chance-help" />
            <small id="upg-chance-help">Ползунок подбирает карту под указанный шанс. Шанс выбранной карты показан в круге.</small>
          </div></details>
        <dialog class="upgrade-picker-panel up-card-picker" id="up-picker-owned" aria-labelledby="upg-owned-heading">
          <div class="upgrade-picker-head">
            <h2 class="upgrade-picker-title" id="upg-owned-heading">Карты для ставки</h2>
            <form method="dialog"><button class="up-preview-help">Готово</button></form>
          </div>
          <div class="upgrade-picker-grid" id="upgrade-owned-grid" role="group" aria-labelledby="upg-owned-heading"></div>
        </dialog>

        <dialog class="upgrade-picker-panel up-card-picker" id="up-picker-targets" aria-labelledby="upg-targets-heading">
          <div class="upgrade-picker-head">
            <h2 class="upgrade-picker-title" id="upg-targets-heading">Карты для цели</h2>
            <form method="dialog"><button class="up-preview-help">Готово</button></form>
          </div>
          <div class="up-preview-filters">
            <div class="up-preview-filter-group">
              <span id="upg-variant-label">Оформление</span>
              <div class="sub-tabs upg-filter-tabs" id="upgrade-target-var-tabs" role="group" aria-labelledby="upg-variant-label">
                <button type="button" class="sub-tab active" data-uvar="normal">Стандарт</button>
                <button type="button" class="sub-tab" data-uvar="chrome">Хром</button>
                <button type="button" class="sub-tab" data-uvar="gold">Золото</button>
              </div>
            </div>
            <div class="up-preview-filter-group">
              <span id="upg-rarity-label">Редкость</span>
              <div class="sub-tabs upg-filter-tabs" id="upgrade-target-rarity-tabs" role="group" aria-labelledby="upg-rarity-label">
                <button type="button" class="sub-tab active" data-urarity="all">Все</button>
                <button type="button" class="sub-tab" data-urarity="common">Обычные</button>
                <button type="button" class="sub-tab" data-urarity="rare">Редкие</button>
                <button type="button" class="sub-tab" data-urarity="epic">Эпические</button>
                <button type="button" class="sub-tab" data-urarity="legendary">Легендарные</button>
              </div>
            </div>
            <label class="up-preview-filter-group">Порядок
              <select id="upgrade-target-sort" aria-label="Порядок целей">
                <option value="ascending">Сначала дешевле</option>
                <option value="descending">Сначала дороже</option>
                <option value="name">По названию</option>
              </select>
            </label>
          </div>
          <div class="upgrade-picker-grid" id="upgrade-targets-grid" role="group" aria-labelledby="upg-targets-heading"></div>
        </dialog>
      <dialog class="up-preview-dialog" id="up-preview-dialog" aria-labelledby="up-preview-help-title">
        <form method="dialog"><button class="up-preview-help" aria-label="Закрыть">×</button></form>
        <h2 id="up-preview-help-title">${copy.help}</h2>
        <ol>${copy.helpSteps.map((step) => `<li>${step}</li>`).join('')}</ol>
      </dialog>
    </div>
  `;
  const help = root.querySelector('#up-preview-dialog');
  root.querySelector('#up-preview-help').addEventListener('click', () => help.showModal());
}
