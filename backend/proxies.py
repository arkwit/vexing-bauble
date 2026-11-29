"""Proxies to print (AP 5.1): the images of each printing, in print size.

The catalog keeps Scryfall's "normal" image (488 x 680), too coarse to print.
Scryfall serves every image in all sizes under the same path, so the "png"
size (745 x 1040, some 300 dpi at 63 x 88 mm) is the stored URI with another
size in it. A double-faced card has an image per face, the back one under
"/back/" instead of "/front/"; each face prints as a card of its own.
"""

from fastapi import APIRouter, Depends
from sqlmodel import Session, col, select

from card_names import latest_printings, owned_printings
from database import get_session
from models import Card, Printing
from schemas import ProxyCard, ProxyCardRef, ProxyCardsRequest, ProxyFace, ProxyPrintingsRequest

router = APIRouter(prefix="/proxies", tags=["proxies"])

# Layouts whose faces each have an image (Scryfall). The catalog keeps the
# number of face images itself since AP 5.1 ("face_images"); this stands in
# for printings not updated since.
DOUBLE_SIDED = {"transform", "modal_dfc", "reversible_card", "double_faced_token", "art_series"}


def print_uri(normal_uri: str) -> str:
    """".../normal/front/a/b/id.jpg?123" -> ".../png/front/a/b/id.png?123"."""
    path, separator, query = normal_uri.partition("?")
    if "/normal/" in path and path.endswith(".jpg"):
        path = path.replace("/normal/", "/png/", 1)[: -len(".jpg")] + ".png"
    return path + separator + query


def is_double_sided(printing: Printing) -> bool:
    data = printing.filter_data or {}
    face_images = data.get("face_images")
    if isinstance(face_images, int):
        return face_images >= 2
    return data.get("layout") in DOUBLE_SIDED


def proxy_faces(card: Card, printing: Printing) -> list[ProxyFace]:
    front = printing.image_uri
    if not front:
        return []
    if not (is_double_sided(printing) and "/front/" in front):
        return [ProxyFace(name=card.name, image_uri=print_uri(front), preview_uri=front)]
    names = [
        face.get("name") or card.name
        for face in (card.filter_data or {}).get("card_faces") or []
    ]
    names += [card.name] * (2 - len(names))
    back = front.replace("/front/", "/back/", 1)
    return [
        ProxyFace(name=name, image_uri=print_uri(uri), preview_uri=uri)
        for name, uri in zip(names, (front, back))
    ]


@router.post("/printings", response_model=list[int | None])
def proxy_printings(request: ProxyPrintingsRequest, session: Session = Depends(get_session)):
    """The printing to print for each card, by its id rather than its name
    (a token or an art card shares the name of a real card): the one you
    own most copies of, else the latest to play with. None: no such card,
    or no printing."""
    card_ids = {ref.card_id for ref in request.cards if ref.card_id is not None}
    oracle_ids = {ref.oracle_id for ref in request.cards if ref.oracle_id is not None}
    cards = session.exec(
        select(Card).where(col(Card.id).in_(card_ids) | col(Card.oracle_id).in_(oracle_ids))
    ).all()
    by_id = {card.id: card for card in cards}
    by_oracle = {card.oracle_id: card for card in cards}
    owned = owned_printings(session, set(by_id))
    latest = latest_printings(session, [card for card in cards if card.id not in owned])

    def choice(ref: ProxyCardRef) -> int | None:
        card = by_id.get(ref.card_id) if ref.card_id is not None else by_oracle.get(ref.oracle_id)
        if card is None:
            return None
        if card.id in owned:
            return owned[card.id]
        printing = latest.get(card.id)
        return printing.id if printing else None

    return [choice(ref) for ref in request.cards]


@router.post("/cards", response_model=list[ProxyCard])
def proxy_cards(request: ProxyCardsRequest, session: Session = Depends(get_session)):
    """The faces to print for each printing, in the order asked for, once
    each. Printings the catalog no longer has are left out."""
    wanted = list(dict.fromkeys(request.printing_ids))
    rows = session.exec(
        select(Printing, Card)
        .join(Card, col(Card.id) == Printing.card_id)
        .where(col(Printing.id).in_(wanted))
    ).all()
    found = {printing.id: (printing, card) for printing, card in rows}
    return [
        ProxyCard(
            printing_id=printing.id,
            card_id=card.id,
            oracle_id=card.oracle_id,
            card_name=card.name,
            set_code=printing.set_code,
            set_name=printing.set_name,
            collector_number=printing.collector_number,
            faces=proxy_faces(card, printing),
        )
        for printing, card in (found[printing_id] for printing_id in wanted if printing_id in found)
    ]
