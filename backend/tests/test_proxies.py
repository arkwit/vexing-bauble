import unittest

from models import Card, Printing
from services.scryfall_catalog import printing_filter_data
from support import ApiTestCase
from test_locations import LocationTestCase

SCRYFALL = "https://cards.scryfall.io/normal/front/0/0/{}.jpg?1783906558"


class ProxyCardTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            bolt = Card(oracle_id="oracle-bolt", name="Lightning Bolt", type_line="Instant")
            delver = Card(
                oracle_id="oracle-delver",
                name="Delver of Secrets // Insectile Aberration",
                filter_data={
                    "card_faces": [{"name": "Delver of Secrets"}, {"name": "Insectile Aberration"}]
                },
            )
            erayo = Card(
                oracle_id="oracle-erayo",
                name="Erayo, Soratami Ascendant // Erayo's Essence",
                filter_data={
                    "card_faces": [{"name": "Erayo, Soratami Ascendant"}, {"name": "Erayo's Essence"}]
                },
            )
            session.add_all([bolt, delver, erayo])
            session.flush()
            session.add_all(
                [
                    Printing(id=1, card_id=bolt.id, scryfall_id="bolt", set_code="lea",
                             collector_number="161", image_uri=SCRYFALL.format("bolt"),
                             filter_data={"layout": "normal"}),
                    # Double-faced by its layout (catalog data from before
                    # the number of face images was kept).
                    Printing(id=2, card_id=delver.id, scryfall_id="delver", set_code="isd",
                             collector_number="51", image_uri=SCRYFALL.format("delver"),
                             filter_data={"layout": "transform"}),
                    # A flip card: two faces, one image.
                    Printing(id=3, card_id=erayo.id, scryfall_id="erayo", set_code="sok",
                             collector_number="35", image_uri=SCRYFALL.format("erayo"),
                             filter_data={"layout": "flip"}),
                    # Double-faced by its face images, whatever the layout.
                    Printing(id=4, card_id=delver.id, scryfall_id="delver-new", set_code="new",
                             collector_number="1", image_uri=SCRYFALL.format("delver-new"),
                             filter_data={"layout": "some_new_layout", "face_images": 2}),
                    Printing(id=5, card_id=bolt.id, scryfall_id="bolt-none", set_code="xxx",
                             collector_number="1"),
                ]
            )
            session.commit()

    def cards(self, printing_ids):
        response = self.client.post("/proxies/cards", json={"printing_ids": printing_ids})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_print_images_in_scryfall_png_size(self):
        [bolt] = self.cards([1])

        self.assertEqual(
            (bolt["card_name"], bolt["set_code"], bolt["collector_number"]),
            ("Lightning Bolt", "lea", "161"),
        )
        self.assertEqual(
            bolt["faces"],
            [
                {
                    "name": "Lightning Bolt",
                    "image_uri": "https://cards.scryfall.io/png/front/0/0/bolt.png?1783906558",
                    "preview_uri": SCRYFALL.format("bolt"),
                }
            ],
        )

    def test_double_faced_cards_print_both_faces(self):
        delver, erayo, newer = self.cards([2, 3, 4])

        self.assertEqual(
            [(face["name"], face["image_uri"]) for face in delver["faces"]],
            [
                ("Delver of Secrets", "https://cards.scryfall.io/png/front/0/0/delver.png?1783906558"),
                ("Insectile Aberration", "https://cards.scryfall.io/png/back/0/0/delver.png?1783906558"),
            ],
        )
        self.assertEqual(
            delver["faces"][1]["preview_uri"],
            "https://cards.scryfall.io/normal/back/0/0/delver.jpg?1783906558",
        )
        self.assertEqual(
            [face["name"] for face in erayo["faces"]],
            ["Erayo, Soratami Ascendant // Erayo's Essence"],
        )
        self.assertEqual(len(newer["faces"]), 2)

    def test_in_the_order_asked_once_each_unknown_ones_left_out(self):
        self.assertEqual(
            [(card["printing_id"], len(card["faces"])) for card in self.cards([3, 1, 999, 3, 5])],
            # Without an image, nothing to print.
            [(3, 1), (1, 1), (5, 0)],
        )

    def test_the_list_must_not_be_empty(self):
        response = self.client.post("/proxies/cards", json={"printing_ids": []})
        self.assertEqual(response.status_code, 422)


class ProxyPrintingTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            bolt = Card(oracle_id="oracle-bolt", name="Lightning Bolt", latest_scryfall_id="bolt-ovnt")
            # Same name as a real card: looked up by name, it would be that one.
            art = Card(oracle_id="oracle-bolt-art", name="Lightning Bolt // Lightning Bolt")
            session.add_all([bolt, art])
            session.flush()
            session.add_all([
                Printing(id=1, card_id=bolt.id, scryfall_id="bolt-lea", set_code="lea",
                         collector_number="161", released_at="1993-08-05",
                         filter_data={"games": ["paper"], "set_type": "core"}),
                Printing(id=2, card_id=bolt.id, scryfall_id="bolt-m10", set_code="m10",
                         collector_number="146", released_at="2009-07-17",
                         filter_data={"games": ["paper"], "set_type": "core"}),
                Printing(id=3, card_id=bolt.id, scryfall_id="bolt-ovnt", set_code="ovnt",
                         collector_number="1", released_at="2023-12-08",
                         filter_data={"games": ["paper"], "set_type": "memorabilia", "oversized": True}),
                Printing(id=4, card_id=art.id, scryfall_id="bolt-art", set_code="alea",
                         collector_number="1", released_at="2024-01-01",
                         filter_data={"games": ["paper"], "set_type": "memorabilia"}),
            ])
            session.commit()
            self.bolt, self.art = bolt.id, art.id

    def choose(self, cards: list[dict], status: int = 200):
        response = self.client.post("/proxies/printings", json={"cards": cards})
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_by_card_the_printing_you_own_most_else_the_latest_to_play_with(self):
        self.assertEqual(
            self.choose([{"card_id": self.bolt}, {"oracle_id": "oracle-bolt"}, {"card_id": self.art},
                         {"card_id": 999}, {"oracle_id": "unknown"}]),
            # The art card is itself, not the real card of its name.
            [2, 2, 4, None, None],
        )
        self.client.post("/printings/1/copies", json={
            "printing_id": 1, "condition": "Near Mint", "finish": "Nonfoil", "language": "English"})
        self.assertEqual(self.choose([{"card_id": self.bolt}]), [1])

    def test_each_card_by_one_id(self):
        self.choose([{}], status=422)
        self.choose([{"card_id": self.bolt, "oracle_id": "oracle-bolt"}], status=422)
        self.choose([], status=422)


class FaceImageTests(unittest.TestCase):
    def test_the_catalog_keeps_how_many_faces_have_an_image_of_their_own(self):
        two_faces = {
            "layout": "transform",
            "card_faces": [
                {"name": "Front", "image_uris": {"normal": "front.jpg"}},
                {"name": "Back", "image_uris": {"normal": "back.jpg"}},
            ],
        }
        one_image = {
            "layout": "flip",
            "image_uris": {"normal": "card.jpg"},
            "card_faces": [{"name": "Up"}, {"name": "Down"}],
        }

        self.assertEqual(printing_filter_data(two_faces)["face_images"], 2)
        self.assertNotIn("face_images", printing_filter_data(one_image))


class ProxiesIntoDeckTests(LocationTestCase):
    def put(self, deck_id: int, items: list[dict], status: int = 200) -> dict:
        response = self.client.post(f"/decks/{deck_id}/proxies", json={"items": items})
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_printed_proxies_go_into_the_deck_and_can_be_undone(self):
        before = self.state()

        result = self.put(self.deck, [{"printing_id": 1, "quantity": 2}])

        self.assertEqual(result["message"], "Put 2 copies into Sauron as proxies: Lightning Bolt")
        self.assertEqual(
            [
                (copy["finish"], copy["home_location_id"], float(copy["purchase_price"]))
                for copy in self.client.get("/copies").json()
                if copy["location_id"] == self.deck
            ],
            # Worth nothing, and no storage location to go back to.
            [("Paper/Proxy", None, 0.0)] * 2,
        )
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(
            (latest["action"], latest["summary"], latest["undo_effect"]),
            ("add", result["message"], "Deletes the 2 copies it created."),
        )
        self.undo_latest()
        self.assertEqual(self.state(), before)

    def test_as_many_as_a_long_deck_list_sends(self):
        result = self.put(self.deck, [{"printing_id": 1, "quantity": 1}] * 600)
        self.assertTrue(result["message"].startswith("Put 600 copies into Sauron"), result["message"])

    def test_one_proxy(self):
        result = self.put(self.deck, [{"printing_id": 1, "quantity": 1}])
        self.assertEqual(result["message"], "Put Lightning Bolt (LEA #161) into Sauron as a proxy")

    def test_only_into_a_deck_and_only_known_printings(self):
        self.put(self.box, [{"printing_id": 1, "quantity": 1}], status=404)
        self.put(self.deck, [{"printing_id": 999, "quantity": 1}], status=404)
        self.put(self.deck, [], status=422)
        self.put(self.deck, [{"printing_id": 1, "quantity": 0}], status=422)
        self.assertEqual(self.client.get("/copies").json(), [])


if __name__ == "__main__":
    unittest.main()
