"use client";

import { APP_LOCALE } from "./locale";
import { formatEuro, MANA_COLORS, type DeckStats, type ManaColor } from "./deck-stats";

const COLOR_NAMES: Record<ManaColor, string> = {
  W: "White",
  U: "Blue",
  B: "Black",
  R: "Red",
  G: "Green",
  C: "Colorless",
};

function cards(count: number) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "card" : "cards"}`;
}

function percent(part: number, whole: number) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

/** The Statistics view of a deck page (AP 3.3). Values are written on the
 * marks; each chart also has a table for screen readers. */
export default function DeckStatsView({ stats }: { stats: DeckStats }) {
  const { ownership, price } = stats;
  const nonland = stats.curve.reduce((total, bar) => total + bar.count, 0);
  const maxCurve = Math.max(1, ...stats.curve.map((bar) => bar.count));
  const totalPips = MANA_COLORS.reduce((total, color) => total + stats.pips[color], 0);
  const totalProduction = MANA_COLORS.reduce((total, color) => total + stats.landColors[color], 0);
  const colors = MANA_COLORS.filter(
    (color) => stats.pips[color] > 0 || stats.landColors[color] > 0
  ).map((color) => ({
    color,
    pips: stats.pips[color],
    pipShare: percent(stats.pips[color], totalPips),
    lands: stats.landColors[color],
    landShare: percent(stats.landColors[color], totalProduction),
  }));
  const maxShare = Math.max(1, ...colors.flatMap((row) => [row.pipShare, row.landShare]));
  const maxType = Math.max(1, ...stats.types.map((item) => item.count));
  const share = Math.round(ownership.share * 100);

  return (
    <div className="deck-stats">
      <div className="deck-stat-tiles">
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Owned</span>
          <strong className="deck-stat-value">{share} %</strong>
          <span
            className="deck-meter"
            role="meter"
            aria-label="Share of the deck you own"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={share}
          >
            <span style={{ width: `${share}%` }} />
          </span>
          <small>
            {ownership.owned.toLocaleString(APP_LOCALE)} of {cards(ownership.listed)};{" "}
            {ownership.proxies > 0 &&
              `${ownership.proxies.toLocaleString(APP_LOCALE)} ${ownership.proxies === 1 ? "proxy" : "proxies"} (≈ ${formatEuro(price.proxies)} as real cards), `}
            {ownership.notOwned.toLocaleString(APP_LOCALE)} not owned. Basic lands count as owned.
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Price of what you lack</span>
          <strong className="deck-stat-value">{formatEuro(price.notOwned)}</strong>
          <small>
            The deck&apos;s {cards(ownership.notOwned)} you do not own, basic lands
            aside, in their chosen printing or else the cheapest.
            {price.notOwnedBesideCards > 0 &&
              ` Beside the deck (e.g. sideboard): ${cards(price.notOwnedBesideCards)} more for ${formatEuro(price.notOwnedBeside)}.`}
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Price of the list</span>
          <strong className="deck-stat-value">{formatEuro(price.total)}</strong>
          <small>
            {price.unpriced > 0
              ? `${cards(price.unpriced)} without a price left out.`
              : "Every copy listed, in categories that count in price."}
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Average mana value</span>
          <strong className="deck-stat-value">
            {stats.averageManaValue === null
              ? "–"
              : stats.averageManaValue.toLocaleString(APP_LOCALE, { maximumFractionDigits: 2 })}
          </strong>
          <small>
            Of {nonland.toLocaleString(APP_LOCALE)} nonland {nonland === 1 ? "card" : "cards"};{" "}
            {stats.lands.toLocaleString(APP_LOCALE)} {stats.lands === 1 ? "land" : "lands"}.
          </small>
        </div>
      </div>

      <div className="deck-charts">
        <section className="deck-chart" aria-labelledby="deck-chart-curve">
          <h3 id="deck-chart-curve">Mana curve</h3>
          <p className="deck-chart-note">Nonland cards by mana value</p>
          <div className="deck-columns" aria-hidden="true">
            {stats.curve.map((bar) => (
              <div className="deck-column" key={bar.label} title={`Mana value ${bar.label}: ${cards(bar.count)}`}>
                <span className="deck-column-track">
                  <span className="deck-column-value">{bar.count > 0 ? bar.count : ""}</span>
                  <span
                    className="deck-column-bar"
                    style={{ height: `${(bar.count / maxCurve) * 100}%` }}
                  />
                </span>
                <span className="deck-column-label">{bar.label}</span>
              </div>
            ))}
          </div>
          <div className="visually-hidden">
            <table>
              <caption>Nonland cards by mana value</caption>
              <tbody>
                {stats.curve.map((bar) => (
                  <tr key={bar.label}>
                    <th scope="row">Mana value {bar.label}</th>
                    <td>{cards(bar.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="deck-chart" aria-labelledby="deck-chart-colors">
          <h3 id="deck-chart-colors">Colors</h3>
          <p className="deck-chart-note">
            Share of the mana symbols in the costs, and of the mana the lands make
          </p>
          <p className="deck-chart-legend" aria-hidden="true">
            <span className="costs">In costs</span>
            <span className="lands">From lands</span>
          </p>
          {colors.length === 0 ? (
            <p className="deck-chart-note">No colored costs or lands yet.</p>
          ) : (
            <div className="deck-color-rows" aria-hidden="true">
              {colors.map((row) => (
                <div className="deck-color-row" key={row.color}>
                  <span className={`mana-glyph mana-${row.color}`}>{row.color}</span>
                  <span className="deck-color-name">{COLOR_NAMES[row.color]}</span>
                  <span className="deck-color-bars">
                    <span
                      className="deck-hbar"
                      title={`${COLOR_NAMES[row.color]} in costs: ${row.pipShare} % (${row.pips} symbols)`}
                    >
                      <span className="deck-hbar-track">
                        <span className="costs" style={{ width: `${(row.pipShare / maxShare) * 100}%` }} />
                      </span>
                      <small>{row.pipShare} %</small>
                    </span>
                    <span
                      className="deck-hbar"
                      title={`${COLOR_NAMES[row.color]} from lands: ${row.landShare} % (${row.lands} ${row.lands === 1 ? "land" : "lands"})`}
                    >
                      <span className="deck-hbar-track">
                        <span className="lands" style={{ width: `${(row.landShare / maxShare) * 100}%` }} />
                      </span>
                      <small>{row.landShare} %</small>
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="visually-hidden">
            <table>
              <caption>Colors: share of mana symbols in costs and of mana from lands</caption>
              <thead>
                <tr>
                  <th scope="col">Color</th>
                  <th scope="col">In costs</th>
                  <th scope="col">From lands</th>
                </tr>
              </thead>
              <tbody>
                {colors.map((row) => (
                  <tr key={row.color}>
                    <th scope="row">{COLOR_NAMES[row.color]}</th>
                    <td>
                      {row.pipShare} % ({row.pips} symbols)
                    </td>
                    <td>
                      {row.landShare} % ({row.lands} {row.lands === 1 ? "land" : "lands"})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="deck-chart" aria-labelledby="deck-chart-types">
          <h3 id="deck-chart-types">Types</h3>
          <p className="deck-chart-note">An artifact creature counts as both</p>
          <div className="deck-type-rows" aria-hidden="true">
            {stats.types.map((item) => (
              <div className="deck-type-row" key={item.type} title={`${item.type}: ${cards(item.count)}`}>
                <span>{item.type}</span>
                <span className="deck-hbar">
                  <span className="deck-hbar-track">
                    <span className="costs" style={{ width: `${(item.count / maxType) * 100}%` }} />
                  </span>
                  <small>{item.count}</small>
                </span>
              </div>
            ))}
          </div>
          <div className="visually-hidden">
            <table>
              <caption>Cards per type</caption>
              <tbody>
                {stats.types.map((item) => (
                  <tr key={item.type}>
                    <th scope="row">{item.type}</th>
                    <td>{cards(item.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
