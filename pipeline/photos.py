"""Download the guide's photos into data/photos: one for each species, all dedicated to the public domain (CC0).

They come from research-grade iNaturalist sightings, whose species other people have confirmed, apart from the truffles
(see below). Each was then chosen by eye, favoring photos that show what the guide says to look for. Run this before guide.py.
"""
import io
import json
import os
import time
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "photos")
LARGE, SMALL = 720, 160  # pixels on the longest side: the open entry, and the list

# Species: iNaturalist sighting, photo, and for tall photos how far down to center the crop (0 to 1, normally the middle).
PICKS = {
    "morel": (111778379, 188740618, 0.3),
    "false-morel": (161180064, 278583161),
    "chicken": (16219800, 24338671),
    "hen": (61887392, 99085994),
    "dryad": (210511905, 372333393),
    "oyster": (19182415, 29461346),
    "golden-oyster": (40064756, 63631349),
    "chanterelle": (202422162, 357498313),
    "trumpet": (313646426, 566420509),
    "jack": (175853648, 305656664),
    "puffball": (419067649, 772222676),
    "lion": (140510991, 240531792),
    "destroying-angel": (88022511, 145183683),
    "death-cap": (63534337, 101979122),
    "fly-agaric": (322628092, 583676489),
    "galerina": (247811413, 442669560),
    "green-parasol": (7108630, 9140284),
    "honey": (101656611, 169790115),
    "shaggy-mane": (21389008, 33086951),
    "king-bolete": (187524159, 327959642),
    "birch-bolete": (137104893, 261097568, 0.15),
    "lobster": (191190267, 335343847),
    "matsutake": (189114226, 331194855),
    "hedgehog": (146690201, 252257130),
    "turkey-tail": (36834943, 58342569),
    "wood-ear": (119113234, 201320469),
    "indigo": (51492660, 81816856),
    "cauliflower": (174147936, 302512365),
    "old-man": (95255362, 158116170),
    "candy-cap": (146858911, 254750985),
    "hawks-wing": (93821391, 155552263),
    "blewit": (105074531, 176213836),
    "meadow": (54039783, 85968966),
    "varnished": (79223344, 129741433),
    "desert-mane": (182808333, 318809851),
    "split-gill": (4943429, 6027360),
    "angel-wings": (185223305, 323453293),
    "sulfur-tuft": (258018718, 462863828),
    "blackberry": (179545373, 312597789),
    "black-raspberry": (124646466, 211290847),
    "red-raspberry": (7315449, 9471877),
    "mulberry": (119870540, 202685287, 0.85),
    "strawberry": (84762208, 139346831),
    "serviceberry": (49868392, 79176632),
    "blueberry": (142054265, 243481614),
    "elderberry": (97655496, 162446858),
    "grape": (67837732, 109705058),
    "chokecherry": (57860663, 92328650),
    "plum": (306984881, 553663285),
    "salmonberry": (219802583, 389087782, 0.15),
    "thimbleberry": (305301210, 550453476),
    "pawpaw": (236811414, 421354806),
    "buffaloberry": (175669186, 305315922),
    "pokeweed": (7966658, 10527849),
    "moonseed": (100518252, 167778052),
    "baneberry": (251585892, 450189007),
    "akala": (298587568, 537855005),
    "truffle-west": (253829723, 454540549),
    "earthball": (180830029, 315057740),
    "chaga": (100161503, 167131214),
    "beefsteak": (397976876, 730003075),
    "persimmon": (63711643, 102315555),
    "prickly-pear": (131517813, 223826587),
    "walnut": (379766274, 694701880),
    "hickory": (126549340, 214725119),
    "acorn": (192021408, 337005060),
    "hazelnut": (15692894, 23420878),
    "buckeye": (195684270, 344321304),
    "ramps": (113954132, 192159562),
    "nettle": (133051036, 226573474),
    "asparagus": (25883245, 40140950),
    "miners-lettuce": (266049306, 477978856),
    "purslane": (52592849, 83613077),
    "garlic-mustard": (266968461, 479707277),
    "lily-valley": (131303031, 223427305),
    "hellebore": (71070139, 115648986),
    "poison-hemlock": (48300892, 76632444),
    "water-hemlock": (1784659, 2160342),
}
# No confirmed sighting of these has a public domain photo, so the species is the photographer's own identification.
UNCONFIRMED = {"truffle-west"}
# Public domain photos from Wikimedia Commons, for species with none on iNaturalist: file, species, who took it.
COMMONS = {"truffle-east": ("File:Pecan truffle.png", "Tuber lyonii", "Matthew E. Smith, USDA")}


def get(url):
    with urlopen(Request(url, headers={"User-Agent": "guide-photo-pipeline"}), timeout=60) as reply:
        return reply.read()


def squared(image, down=0.5):
    """Tall photos become square, so an open entry isn't all picture. Wide ones are left alone."""
    return ImageOps.fit(image, (image.width,) * 2, centering=(0.5, down)) if image.height > image.width else image


def save(species, data, down):
    """Write both sizes, without the camera's own data, which can include where the photo was taken."""
    image = squared(ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB"), *down)
    large = ImageOps.contain(image, (LARGE, LARGE), Image.Resampling.LANCZOS)
    large.save(os.path.join(OUT, f"{species}.webp"), quality=78, method=6)
    ImageOps.fit(image, (SMALL, SMALL), Image.Resampling.LANCZOS).save(os.path.join(OUT, f"{species}-small.webp"), quality=75, method=6)
    return dict(width=large.width, height=large.height)


def main():
    os.makedirs(OUT, exist_ok=True)
    sightings = {}
    wanted = [str(pick[0]) for pick in PICKS.values()]
    for start in range(0, len(wanted), 30):
        reply = json.loads(get(f"https://api.inaturalist.org/v1/observations?per_page=30&id={','.join(wanted[start:start + 30])}"))
        sightings |= {s["id"]: s for s in reply["results"]}
        time.sleep(1.05)

    credits = {}
    for species, (sighting, number, *down) in PICKS.items():
        s = sightings[sighting]
        photo = next(p for p in s["photos"] if p["id"] == number)
        if photo["license_code"] != "cc0" or (s["quality_grade"] != "research" and species not in UNCONFIRMED):
            raise SystemExit(f"{species}: photo {number} is no longer CC0 and research grade. Choose another.")
        size = save(species, get(photo["url"].replace("square", "large")), down)
        credits[species] = dict(shows=s["taxon"]["name"], by=s["user"].get("name") or s["user"]["login"], **size,
                                source=f"https://www.inaturalist.org/observations/{sighting}", **({"unconfirmed": True} if species in UNCONFIRMED else {}))
        time.sleep(0.2)
    for species, (title, shows, by) in COMMONS.items():
        query = urlencode(dict(action="query", format="json", titles=title, prop="imageinfo", iiprop="url|extmetadata"))
        info = next(iter(json.loads(get(f"https://commons.wikimedia.org/w/api.php?{query}"))["query"]["pages"].values()))["imageinfo"][0]
        if info["extmetadata"]["LicenseShortName"]["value"] != "Public domain":
            raise SystemExit(f"{species}: {title} is no longer listed as public domain. Choose another.")
        credits[species] = dict(shows=shows, by=by, **save(species, get(info["url"]), ()), source=f"https://commons.wikimedia.org/wiki/{quote(title.replace(' ', '_'), safe=':')}")
    with open(os.path.join(OUT, "credits.json"), "w", encoding="utf8", newline="\n") as f:
        json.dump(credits, f, ensure_ascii=False, indent=1)
    print(len(credits), "photos,", sum(e.stat().st_size for e in os.scandir(OUT)) // 1024, "KB")


if __name__ == "__main__":
    main()
