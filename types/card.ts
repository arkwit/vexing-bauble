
export interface OwnedCopy {
  id: number;
  printing_id: number;
  location_id: number | null;
  condition: string;
  finish: string;
  language: string;
  purchase_price: number | string | null;
  purchase_date: string | null;
  notes: string | null;
  /** While in a deck: the storage location it goes back to. */
  home_location_id?: number | null;
  /** Marked by you for the trade list (AP 6.3). */
  for_trade?: boolean;
}

export interface Printing {
  id: number;
  scryfall_id: string;
  set_code: string;
  collector_number: string;
  set_name?: string | null;
  rarity: string | null;
  image_uri: string | null;
  art_crop_uri?: string | null;
  eur_price: number | string | null;
  eur_foil_price: number | string | null;
  eur_etched_price: number | string | null;
  filter_data?: Record<string, unknown> | null;
  copies: OwnedCopy[];
}

export interface Card {
  id: number;
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  type_line: string | null;
  oracle_text: string | null;
  filter_data?: Record<string, unknown> | null;
  printings: Printing[];
}

