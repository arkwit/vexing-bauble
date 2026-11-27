import type { Location } from "../actions";

/** <option>s for a location <select>: storage locations, decks, loans. */
export default function LocationOptions({
  locations,
  optionValue = (location) => String(location.id),
}: {
  locations: Location[];
  optionValue?: (location: Location) => string;
}) {
  const storage = locations.filter((location) => location.kind === "storage");
  const decks = locations.filter((location) => location.kind === "deck");
  const loans = locations.filter((location) => location.kind === "lent");
  const options = (list: Location[]) =>
    list.map((location) => (
      <option key={location.id} value={optionValue(location)}>
        {location.name}
      </option>
    ));

  return (
    <>
      {storage.length > 0 && <optgroup label="Locations">{options(storage)}</optgroup>}
      {decks.length > 0 && <optgroup label="Decks">{options(decks)}</optgroup>}
      {loans.length > 0 && <optgroup label="Lent out">{options(loans)}</optgroup>}
    </>
  );
}
