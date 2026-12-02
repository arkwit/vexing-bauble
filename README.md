The backend is started by loading `.venv/bin/activate` and then `fastapi run` in the backend folder.
The frontent is started by `npm run dev`

On Windows, `.\run_server.ps1` starts both. Without a switch, the frontend runs
as a production build (`next start`), which is several times faster than the
development server; it builds first whenever a source file was changed, added
or deleted since the last build, so restart it to see a change. It does not
build while another production server of this folder runs, as the build would
break it. `.\run_server.ps1 -Dev` starts the
development server (`next dev`), which shows changes at once.

## Local card catalog

The first catalog download is started with the **Download card catalog** button
on a collection page. It downloads Scryfall's Default Cards bulk data
and syncs card identities and printings into the local SQLite database. This
one-time download is about 80 MB and can take a while. Later backend starts
check for updates in the background. Searches and printing selection use the
local database rather than making Scryfall requests while typing. Card-name
searches use a SQLite trigram index for fast substring matches.
The printing chooser can be filtered by set, collector number, release year,
and finish.

ManaBox CSV imports use the `Added` column as the purchase date when a
dedicated purchase-date column is not present. Collection sorting includes the
most recent copy purchase date and the average recorded purchase price per
copy; printings without the corresponding purchase data sort last. Choose a
sort key and direction separately; changing the key selects its conventional
default direction, which can then be changed independently.

Printing EUR prices are synced from Scryfall's nonfoil, foil, and etched price
fields with catalog updates. The collection shows average current value and
average price change per owned copy, based on each copy's finish; proxies and
paper copies are valued at €0. Price changes treat missing purchase prices as
zero, while relative change uses the recorded purchase cost as its baseline.
When no purchase price is entered for a new copy or ManaBox import, the current
finish price is used when available. Purchase prices are treated as EUR;
ManaBox rows with a non-EUR purchase-price currency are rejected during CSV
validation.

## Locations

Each physical copy is in at most one location: a binder, box, deck box or other
place to store cards. The dashboard shows the portfolio chart and location
overview; use the side menu to open All collection, Unassigned, the History or
an individual location. Collection pages contain the card list, ManaBox import
and export, and card-addition features. Copies can be assigned while adding or
editing them, or reassigned in bulk. Deleting a location preserves its copies
and moves them to Unassigned; the History page can undo it.
Locations have a type, a custom color and a cover chosen by searching for a
card and selecting one of its printings; the cover uses the printing's artwork
crop.
The dashboard shows total current EUR value, collection change and copy count
in a color-coded donut chart. Location cards show each location's copy count,
current value and change; copies without a recorded purchase price are omitted
from the dashboard's change calculation.

## New-copy defaults

Use **Settings** on a collection page to set the default language, condition,
and finish for new copies. These preferences are saved in the current browser.
New copies use the current local date as their purchase-date default.

## Tests

`npm test` runs all tests: the frontend logic (`app/*.test.ts`) with Node's
built-in test runner, and the backend tests (`backend/tests`) with unittest.
`npm test -- frontend` or `npm test -- backend` runs a single suite. Backend
tests use temporary databases (`backend/tests/support.py`) and fail if they
try to reach Scryfall; the runner also points `VEXING_BAUBLE_DATABASE` at a
throwaway file, so no test can touch the real collection.

## Raspberry Pi build

Every push to `main` that changes more than Markdown files runs
`.github/workflows/build-pi.yml`: it runs the tests, builds the app with
`VEXING_BAUBLE_PI_BUILD=1` and pushes the result to the private
`vexing-bauble-build` repo, which the Raspberry Pi pulls hourly. Nothing is
pushed if the tests or the build fail. The variable switches `next.config.ts`
to a self-contained server (`output: "standalone"`, started with
`node server.js`) and lets browsers load card images straight from Scryfall
instead of resizing them on the Pi. Local development is unaffected.
