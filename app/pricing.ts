// A copy's market price by its finish, as the backend counts it
// (services/pricing.py): proxies are worth nothing.

export type EuroPrices = {
  eur?: number | string | null;
  eur_foil?: number | string | null;
  eur_etched?: number | string | null;
};

export function getCurrentEuroPrice(finish: string, prices?: EuroPrices) {
  const normalizedFinish = finish.trim().toLowerCase();
  if (["paper", "proxy", "paper/proxy"].includes(normalizedFinish)) {
    return 0;
  }

  const price =
    normalizedFinish === "foil"
      ? prices?.eur_foil
      : normalizedFinish === "etched"
        ? prices?.eur_etched
        : prices?.eur;
  if (price === null || price === undefined) {
    return null;
  }

  const amount = Number(price);
  return Number.isFinite(amount) ? amount : null;
}
