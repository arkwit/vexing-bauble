// Builders for Card/Printing/OwnedCopy objects in frontend tests.
import type { Card, OwnedCopy, Printing } from "@/types/card";

export function makeCopy(
  id: number,
  locationId: number | null,
  overrides: Partial<OwnedCopy> = {}
): OwnedCopy {
  return {
    id,
    printing_id: 0,
    location_id: locationId,
    condition: "Near Mint",
    finish: "Nonfoil",
    language: "English",
    purchase_price: null,
    purchase_date: null,
    notes: null,
    ...overrides,
  };
}

export function makePrinting(
  id: number,
  setCode: string,
  collectorNumber: string,
  copies: OwnedCopy[] = [],
  overrides: Partial<Printing> = {}
): Printing {
  return {
    id,
    scryfall_id: `scryfall-${id}`,
    set_code: setCode,
    collector_number: collectorNumber,
    rarity: "common",
    image_uri: null,
    eur_price: null,
    eur_foil_price: null,
    eur_etched_price: null,
    filter_data: {},
    copies: copies.map((copy) => ({ ...copy, printing_id: id })),
    ...overrides,
  };
}

export function makeCard(
  id: number,
  name: string,
  printings: Printing[] = [],
  overrides: Partial<Card> = {}
): Card {
  return {
    id,
    oracle_id: `oracle-${id}`,
    name,
    mana_cost: null,
    type_line: null,
    oracle_text: null,
    filter_data: {},
    printings,
    ...overrides,
  };
}

/** The card data of a deck entry (statistics, format checks) that most tests
 * do not care about. */
export const NO_CARD_DATA = {
  cmc: null,
  color_identity: [],
  produced_mana: [],
  legalities: {},
  oracle_text: null,
  price_eur: null,
};
