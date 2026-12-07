"""Unit tests for the city area tools: python3 -m unittest discover -s tools/city-areas -p 'test_*.py'.
All geometry here is made up."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import builder  # noqa: E402
import sources  # noqa: E402


class WriteAreaTest(unittest.TestCase):
    def test_writes_the_area_and_upserts_the_index(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            area = {"label": "Open sea", "origin": [0.01, 0.01], "bounds": [-100, 100, -100, 100], "trees": []}
            sources.write_area(out, "sea", area)
            sources.write_area(out, "sea", {**area, "label": "Open sea 2"})
            sources.write_area(out, "bay", {**area, "label": "Bay"})
            index = json.loads((out / "index.json").read_text())
            self.assertEqual([a["id"] for a in index["areas"]], ["bay", "sea"])
            self.assertEqual(index["areas"][1]["label"], "Open sea 2")
            self.assertEqual(json.loads((out / "sea.json").read_text())["name"], "sea")
            self.assertEqual(sources.load_area(out / "sea.json")["label"], "Open sea 2")

    def test_refuses_unsafe_ids(self):
        with tempfile.TemporaryDirectory() as d:
            for bad in ("../x", "Upper", "", "a b"):
                with self.assertRaises(SystemExit):
                    sources.write_area(Path(d), bad, {"origin": [0, 0], "bounds": [0, 1, 0, 1]})

    def test_reads_traquets_bundles(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "a.js"
            p.write_text('// generated\nwindow.STYLISED_AREA = {"name":"a","origin":[0,0]};\n')
            self.assertEqual(sources.load_area(p)["name"], "a")


class LambertTest(unittest.TestCase):
    def test_round_trip(self):
        x, y = sources.wgs84_to_lambert72(4.36, 50.84)
        lon, lat = sources.lambert72_to_wgs84(x, y)
        self.assertAlmostEqual(lon, 4.36, places=6)
        self.assertAlmostEqual(lat, 50.84, places=6)


try:
    import shapely  # noqa: F401

    import merge
except ImportError:  # world/merge dependencies not installed
    merge = None


class Identity:
    def rings(self, rings):
        return rings


@unittest.skipIf(merge is None, "needs requirements.txt")
class NamedBuildingsTest(unittest.TestCase):
    """Whole buildings go to Mapbox's landmark model: 30% overlap with a named footprint, or a listed point."""

    square = lambda self, x, z, s=10: [[[x, z], [x + s, z], [x + s, z + s], [x, z + s]]]  # noqa: E731

    def test_overlap_and_points(self):
        B = {"outlines": [self.square(0, 0), self.square(100, 0), self.square(200, 0), self.square(300, 0)]}
        named = shapely.union_all([shapely.box(0, 0, 4, 10), shapely.box(100, 0, 102, 10)])  # 40% and 20% of a building
        got = merge.named_solids(Identity(), B, named, points=[(305, 5)])
        self.assertEqual(got, {0, 3})

    def test_no_per_building_data(self):
        self.assertIsNone(merge.named_solids(Identity(), {"outlines": []}, shapely.box(0, 0, 1, 1)))



class BuildRequestTest(unittest.TestCase):
    def test_accepts_a_grid_square(self):
        req = builder.parse_request({"id": "cm1_m1", "lat": -0.005, "lon": -0.005, "half": 650, "label": "Open sea", "priority": True})
        self.assertEqual((req["id"], req["half"], req["label"], req["priority"]), ("cm1_m1", 650.0, "Open sea", True))

    def test_refuses_bad_ids_and_places(self):
        for body in ({"id": "../x", "lat": 0, "lon": 0}, {"id": "a", "lat": 91, "lon": 0}, {"id": "a", "lat": 0, "lon": 0, "half": 5000}):
            with self.assertRaises(ValueError):
                builder.parse_request(body)


class RestoreTest(unittest.TestCase):
    def test_requeues_saved_work_and_old_grid_areas(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as c:
            Path(a, "index.json").write_text(json.dumps({"areas": [
                {"id": "c10_20", "label": "Old", "origin": [0.01, 0.02], "bounds": [-650, 650, -650, 650]},
                {"id": "sea", "label": "Hand-built", "origin": [0.0, 0.0], "bounds": [-650, 650, -650, 650]},
                {"id": "c11_20", "label": "Current", "origin": [0.02, 0.02], "bounds": [-650, 650, -650, 650], "format": 99},
            ]}))
            Path(c, builder.QUEUE_FILE).write_text(json.dumps([{"id": "c1_1", "lat": 0.001, "lon": 0.001, "half": 650, "label": "Saved"}]))
            builder.AREAS_DIR, builder.CACHE_DIR = Path(a), Path(c)
            builder.jobs.clear()
            self.assertEqual(builder.restore(), 2)
            self.assertEqual(sorted(builder.jobs), ["c10_20", "c1_1"])
            saved = json.loads(Path(c, builder.QUEUE_FILE).read_text())
            self.assertEqual({j["id"] for j in saved}, {"c10_20", "c1_1"})

class OsmLocalTest(unittest.TestCase):
    """Local OpenStreetMap extracts (osm_local.py), with a made-up index and a made-up .osm.pbf."""

    def test_picks_the_smallest_extract_containing_the_point(self):
        import osm_local

        sq = lambda w, s, e, n: {"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]}  # noqa: E731
        index = {"features": [
            {"properties": {"id": "europe", "name": "Europe", "urls": {"pbf": "https://x/europe.pbf"}}, "geometry": sq(-10, 35, 30, 70)},
            {"properties": {"id": "region", "name": "Region", "urls": {"pbf": "https://x/region.pbf"}}, "geometry": sq(4, 50, 5, 51)},
            {"properties": {"id": "elsewhere", "name": "Elsewhere", "urls": {"pbf": "https://x/e.pbf"}}, "geometry": sq(10, 10, 11, 11)},
        ]}
        self.assertEqual(osm_local.pick_extract(index, 50.5, 4.5)["id"], "region")
        self.assertEqual(osm_local.pick_extract(index, 60, 20)["id"], "europe")
        self.assertIsNone(osm_local.pick_extract(index, -40, 100))

    def test_reads_a_cut_like_overpass_would_answer(self):
        try:
            import osmium
        except ImportError:
            self.skipTest("pyosmium not installed")
        import osm_local

        with tempfile.TemporaryDirectory() as d:
            p = str(Path(d, "cut.osm.pbf"))
            w = osmium.SimpleWriter(p)
            w.add_node(osmium.osm.mutable.Node(id=1, location=(0.10, 0.10), tags={"highway": "crossing"}))
            w.add_node(osmium.osm.mutable.Node(id=2, location=(0.11, 0.10), tags={}))
            w.add_node(osmium.osm.mutable.Node(id=3, location=(0.12, 0.10), tags={"natural": "tree"}))
            w.add_node(osmium.osm.mutable.Node(id=4, location=(0.12, 0.11), tags={"shop": "bakery"}))
            w.add_way(osmium.osm.mutable.Way(id=10, nodes=[1, 2, 3], tags={"highway": "residential"}))
            w.add_way(osmium.osm.mutable.Way(id=11, nodes=[2, 4], tags={"building": "yes"}))
            w.close()
            els = {(e["type"], e["id"]): e for e in osm_local.overpass_json(Path(p))["elements"]}
        self.assertEqual(set(els), {("node", 1), ("node", 2), ("node", 3), ("way", 10)})
        self.assertEqual(els[("way", 10)]["nodes"], [1, 2, 3])
        self.assertEqual(els[("node", 1)]["tags"], {"highway": "crossing"})
        self.assertNotIn("tags", els[("node", 2)])


if __name__ == "__main__":
    unittest.main()
