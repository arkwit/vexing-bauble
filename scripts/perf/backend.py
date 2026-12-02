"""Measures the backend's read endpoints (PERFORMANCE.md, P0).

Start the measuring setup first (node scripts/perf/serve.mjs), then:

    python scripts/perf/backend.py [--base http://127.0.0.1:8001] [--runs 3] [--json out.json] [--read-only]

Each endpoint is called --runs times; the table shows the first call, the best
one and the size of the answer. "GET /collection (nach Änderung)" marks a copy
for trade and takes the mark back, reading the collection after each, as the
backend builds it anew after a change. That changes the database (History
records both), so it runs only against the measuring setup, whose database is
a copy; --read-only leaves it out and changes nothing, e.g. to measure the
backend on the Raspberry Pi. Only the standard library is used, so any
Python 3 works.
"""

import argparse
import json
import sys
import time
import urllib.parse
import urllib.request

# The backend of scripts/perf/serve.mjs, on a copy of the database.
MEASURING_SETUP = "http://127.0.0.1:8001"


def call(base: str, method: str, path: str, body=None) -> tuple[float, bytes]:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        base + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"} if data else {},
    )
    start = time.perf_counter()
    with urllib.request.urlopen(request, timeout=120) as response:
        payload = response.read()
    return (time.perf_counter() - start) * 1000, payload


def measure(base: str, runs: int, method: str, path: str, body=None) -> dict:
    timings = []
    size = 0
    for _ in range(runs):
        elapsed, payload = call(base, method, path, body)
        timings.append(elapsed)
        size = len(payload)
    return {
        "endpoint": f"{method} {path.split('?')[0]}",
        "first_ms": round(timings[0], 1),
        "best_ms": round(min(timings), 1),
        "bytes": size,
    }


def measure_after_change(base: str, copy: dict) -> dict:
    """After a change the collection is built anew; the backend keeps it in
    memory until then (P2). Marks a copy for trade and takes it back, also
    when stopped in between (Ctrl+C, a timeout)."""
    def mark(for_trade: bool) -> None:
        call(base, "PUT", "/copies/bulk", {"copy_ids": [copy["id"]], "for_trade": for_trade})

    rebuilt = []
    mark(not copy["for_trade"])
    try:
        elapsed, payload = call(base, "GET", "/collection")
        rebuilt.append(elapsed)
    finally:
        mark(copy["for_trade"])
    elapsed, payload = call(base, "GET", "/collection")
    rebuilt.append(elapsed)
    return {
        "endpoint": "GET /collection (nach Änderung)",
        "first_ms": round(rebuilt[0], 1),
        "best_ms": round(min(rebuilt), 1),
        "bytes": len(payload),
    }


def format_size(size: int) -> str:
    if size >= 1_000_000:
        return f"{size / 1_000_000:.1f} MB"
    if size >= 1_000:
        return f"{size / 1_000:.0f} kB"
    return f"{size} B"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default=MEASURING_SETUP)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--json", help="also write the results to this file")
    parser.add_argument(
        "--read-only",
        action="store_true",
        help="leave out the measurement that changes the database",
    )
    options = parser.parse_args()
    # The Windows console would garble the umlauts of the table.
    sys.stdout.reconfigure(encoding="utf-8")
    base = options.base.rstrip("/")
    runs = options.runs
    if not options.read_only and base not in (MEASURING_SETUP, "http://localhost:8001"):
        parser.error(
            f"{base} is not the measuring setup ({MEASURING_SETUP}), and the measurement "
            "would change its database: add --read-only."
        )

    # /collection first, while nothing is warm; its answer gives the ids the
    # other calls need.
    results = [measure(base, runs, "GET", "/collection")]
    _, payload = call(base, "GET", "/collection")
    collection = json.loads(payload)
    printings = [printing for card in collection for printing in card["printings"]]
    _, payload = call(base, "GET", "/locations")
    locations = json.loads(payload)
    deck = next((location for location in locations if location["kind"] == "deck"), None)

    if not options.read_only:
        results.append(measure_after_change(base, printings[0]["copies"][0]))

    # The most valuable printing has a price history worth reading.
    priced = max(printings, key=lambda printing: float(printing.get("eur_price") or 0))
    names = [{"name": card["name"]} for card in collection[:100]]
    card_refs = [{"card_id": card["id"]} for card in collection[:100]]
    printing_ids = [printing["id"] for printing in printings[:100]]

    calls = [
        ("GET", "/locations", None),
        ("GET", "/decks/needs", None),
        ("GET", "/copies", None),
        ("GET", "/prices/collection", None),
        ("GET", "/prices/movers", None),
        ("GET", f"/prices/printings/{priced['id']}", None),
        ("GET", "/alerts", None),
        ("GET", "/scryfall/search?" + urllib.parse.urlencode({"q": "lightning"}), None),
        ("POST", "/cards/resolve", {"lines": names}),
        ("POST", "/proxies/printings", {"cards": card_refs}),
        ("POST", "/proxies/cards", {"printing_ids": printing_ids}),
    ]
    if deck is not None:
        calls.append(("GET", f"/decks/{deck['id']}", None))
    for method, path, body in calls:
        results.append(measure(base, runs, method, path, body))

    print(f"\nBackend {base}, {len(collection)} cards, {len(printings)} printings, "
          f"best of {runs}\n")
    print("| Endpunkt | Erster Aufruf | Bester | Größe |")
    print("|---|---|---|---|")
    for result in results:
        print(f"| `{result['endpoint']}` | {result['first_ms']:.0f} ms "
              f"| {result['best_ms']:.0f} ms | {format_size(result['bytes'])} |")

    if options.json:
        with open(options.json, "w", encoding="utf-8") as file:
            json.dump(results, file, indent=2)


if __name__ == "__main__":
    main()
