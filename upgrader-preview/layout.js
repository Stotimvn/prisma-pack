import { upgradeCopy as copy } from './copy.js?v=shell-2';

export function renderUpgradeLayout(root) {
  root.innerHTML = `
<div class="upgrade-shell up-preview">
      <header class="up-preview-head">
        <div class="up-head-brand">
          <div class="up-head-icon" aria-hidden="true">
            <svg viewBox="0 0 36 36" fill="none">
              <path d="M18 4L31 11.5L18 19L5 11.5L18 4Z" fill="url(#upStackTop)"/>
              <path d="M5 17.5L18 25L31 17.5" stroke="#94a3b8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M5 23.5L18 31L31 23.5" stroke="#64748b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
              <defs>
                <linearGradient id="upStackTop" x1="5" y1="4" x2="31" y2="19" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#f1f5f9"/>
                  <stop offset="1" stop-color="#94a3b8"/>
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div>
            <h1>${copy.title}</h1>
            <p>${copy.subtitle}</p>
          </div>
        </div>
        <div class="upgrade-top-meta">
          <span class="upgrade-pill" id="upgrade-rating-pill">★ Рейтинг: 0</span>
          <button type="button" class="up-preview-help" id="up-preview-help">? ${copy.help}</button>
        </div>
      </header>

      <div class="upgrade-arena">
        <div class="upg-showcase-card" id="upg-source-card">
          <button type="button" class="upg-clear-btn" id="upg-source-clear" aria-label="Убрать все карты" title="Убрать все карты">×</button>
          <div class="up-preview-panel-head">
            <div>
              <h2 id="upgrade-source-name">${copy.source}</h2>
              <p>${copy.sourceHint}</p>
            </div>
            <span class="upgrade-pill gold-val" id="upgrade-source-val">0 / 6</span>
          </div>
          <div class="up-preview-stake up-stake-grid-6" id="upgrade-source-slot"></div>
        </div>

        <div class="upg-center-col" id="upg-summary" tabindex="-1" aria-label="Шанс и запуск апгрейда">
          <div class="upgrade-wheel-wrap up-metal-wheel">
            <span class="up-wheel-bolt b-tl" aria-hidden="true"></span>
            <span class="up-wheel-bolt b-tr" aria-hidden="true"></span>
            <span class="up-wheel-bolt b-bl" aria-hidden="true"></span>
            <span class="up-wheel-bolt b-br" aria-hidden="true"></span>
            <svg class="upgrade-wheel-svg" viewBox="0 0 240 240">
              <defs>
                <linearGradient id="upgGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stop-color="#fef08a" />
                  <stop offset="45%" stop-color="#f59e0b" />
                  <stop offset="100%" stop-color="#ea580c" />
                </linearGradient>
              </defs>
              <circle class="upgrade-wheel-outer-ticks" cx="120" cy="120" r="106"></circle>
              <path class="upgrade-wheel-arc-outer" id="upgrade-wheel-arc-outer-left" d="M120 14 A106 106 0 0 0 120 226" />
              <path class="upgrade-wheel-arc-outer" id="upgrade-wheel-arc-outer-right" d="M120 14 A106 106 0 0 1 120 226" />
              <circle class="upgrade-wheel-track" cx="120" cy="120" r="88"></circle>
              <path class="upgrade-wheel-arc" id="upgrade-wheel-arc-left" d="M120 32 A88 88 0 0 0 120 208" />
              <path class="upgrade-wheel-arc" id="upgrade-wheel-arc-right" d="M120 32 A88 88 0 0 1 120 208" />
              <circle class="up-wheel-inner-ticks" cx="120" cy="120" r="70"></circle>
            </svg>
            <div class="upgrade-wheel-needle-ring" id="upgrade-wheel-needle">
              <div class="upgrade-wheel-needle"></div>
            </div>
            <div class="upgrade-wheel-center">
              <div class="upgrade-chance-val" id="upgrade-chance-val">0 %</div>
              <div class="upgrade-chance-sub" id="upgrade-chance-sub">Шанс успеха</div>
            </div>
            <button type="button" class="upgrade-cashback-btn" id="upgrade-cashback-btn" hidden>Забрать кэшбэк</button>
          </div>

          <button type="button" class="upgrade-cta-btn" id="upgrade-go-btn" disabled>Апгрейд</button>
          <div class="upg-luck-box" id="upg-luck-box" title="Неудачи заряжают копилку. На 100% следующий апгрейд гарантирует карту: Эпик (45%), Хром (35%) или Золото (20%)!">
            <div class="upg-luck-head">
              <span class="upg-luck-label" id="upg-luck-label">Копилка удачи</span>
              <span class="upg-luck-pct" id="upg-luck-pct">0%</span>
            </div>
            <div class="upg-luck-track"><div class="upg-luck-fill" id="upg-luck-fill"></div></div>
            <div class="upg-luck-sub" id="upg-luck-sub">Неудачи заряжают гарант: Эпик 45% · Хром 35% · Золото 20%</div>
          </div>
          <div class="upgrade-result-banner" id="upgrade-result-banner" role="status"></div>
        </div>

        <div class="upg-showcase-card" id="upg-target-card">
          <button type="button" class="upg-clear-btn" id="upg-target-clear" aria-label="Убрать цель" title="Убрать цель">×</button>
          <div class="up-preview-panel-head">
            <div>
              <h2>${copy.target}</h2>
              <p>${copy.targetHint}</p>
            </div>
            <div class="up-target-meta-right">
              <div class="upgrade-slot-name" id="upgrade-target-name"></div>
              <div class="upgrade-slot-val" id="upgrade-target-val"></div>
            </div>
          </div>
          <div class="up-target-center-wrap">
            <div class="upgrade-slot-box" id="upgrade-target-slot"></div>
          </div>
          <div class="up-target-presets" id="upg-target-presets" role="group" aria-label="Быстрый подбор цели">
            <button type="button" class="upg-preset-btn" data-up-mult="2">X2</button>
            <button type="button" class="upg-preset-btn" data-up-mult="4">X4</button>
            <button type="button" class="upg-preset-btn" data-up-mult="8">X8</button>
            <button type="button" class="upg-preset-btn" data-up-pct="35">35%</button>
            <button type="button" class="upg-preset-btn" data-up-pct="55">55%</button>
            <button type="button" class="upg-preset-btn" data-up-pct="75">75%</button>
          </div>
        </div>
      </div>

      <div class="upgrade-pickers up-always-visible-pickers">
        <section class="upgrade-picker-panel up-owned-panel" id="up-picker-owned" aria-labelledby="upg-owned-heading">
          <div class="upgrade-picker-head">
            <h2 class="upgrade-picker-title" id="upg-owned-heading">Твои карты</h2>
            <div class="sub-tabs upg-filter-tabs" id="upgrade-owned-rarity-tabs" role="group" aria-label="Фильтр ваших карт по редкости">
              <button type="button" class="sub-tab active" data-uorarity="all">Все</button>
              <button type="button" class="sub-tab" data-uorarity="common">Обычные</button>
              <button type="button" class="sub-tab" data-uorarity="rare">Редкие</button>
              <button type="button" class="sub-tab" data-uorarity="epic">Эпик</button>
              <button type="button" class="sub-tab" data-uorarity="legendary">Лега</button>
            </div>
          </div>
          <div class="upgrade-picker-grid up-scroll-grid-4" id="upgrade-owned-grid" role="group" aria-labelledby="upg-owned-heading"></div>
        </section>

        <section class="upgrade-picker-panel up-target-panel" id="up-picker-targets" aria-labelledby="upg-targets-heading">
          <div class="upgrade-picker-head">
            <h2 class="upgrade-picker-title" id="upg-targets-heading">Карты для цели</h2>
            <div class="sub-tabs upg-filter-tabs" id="upgrade-target-rarity-tabs" role="group" aria-label="Фильтр целей по редкости">
              <button type="button" class="sub-tab active" data-urarity="all">Все</button>
              <button type="button" class="sub-tab" data-urarity="common">Обычные</button>
              <button type="button" class="sub-tab" data-urarity="rare">Редкие</button>
              <button type="button" class="sub-tab" data-urarity="epic">Эпические</button>
              <button type="button" class="sub-tab" data-urarity="legendary">Легендарные</button>
            </div>
          </div>
          <div class="up-preview-filters-bar">
            <div class="up-preview-filter-group">
              <span id="upg-variant-label">Оформление:</span>
              <div class="sub-tabs upg-filter-tabs" id="upgrade-target-var-tabs" role="group" aria-labelledby="upg-variant-label">
                <button type="button" class="sub-tab active" data-uvar="normal">Стандарт</button>
                <button type="button" class="sub-tab" data-uvar="chrome">Хром</button>
                <button type="button" class="sub-tab" data-uvar="gold">Золото</button>
              </div>
            </div>
            <select id="upgrade-target-sort" aria-label="Порядок целей">
              <option value="ascending">Сначала дешевле</option>
              <option value="descending">Сначала дороже</option>
              <option value="name">По названию</option>
            </select>
          </div>
          <div class="upgrade-picker-grid up-scroll-grid-4" id="upgrade-targets-grid" role="group" aria-labelledby="upg-targets-heading"></div>
        </section>
      </div>

      <dialog class="up-preview-dialog" id="up-preview-dialog" aria-labelledby="up-preview-help-title">
        <form method="dialog"><button class="up-preview-help" aria-label="Закрыть">×</button></form>
        <h2 id="up-preview-help-title">${copy.help}</h2>
        <ol>${copy.helpSteps.map((step) => `<li>${step}</li>`).join('')}</ol>
      </dialog>
    </div>
  `;
  const help = root.querySelector('#up-preview-dialog');
  root.querySelector('#up-preview-help')?.addEventListener('click', () => help?.showModal());
}
