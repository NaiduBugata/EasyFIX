"""Names and shapes of places, shared by the location import and the location search."""
import re
import unicodedata

STATES = {'28': 'Andhra Pradesh', '36': 'Telangana'}
# Order in which kinds of places are listed when several match equally well.
KINDS = ['Municipal Corporation', 'Municipality', 'Nagar Panchayat', 'Town', 'Suburb', 'Neighbourhood', 'Locality',
         'Village', 'Post office area', 'Hamlet', 'Ward']


def plain(text):
    """Lower case letters and digits of any script, single spaces."""
    text = unicodedata.normalize('NFKC', text or '').lower().replace('&', ' and ')
    return ' '.join(re.sub(r'[^\w\s]|_', ' ', text).split())


def sound(text):
    """Spelling-tolerant form of a romanised Telugu name: Chilakaluripeta, Chilakaluripet and Chilakalurupet's vowels agree."""
    s = re.sub(r'[^a-z0-9]', '', plain(text))
    for a, b in (('chh', 'ch'), ('th', 't'), ('dh', 'd'), ('bh', 'b'), ('kh', 'k'), ('gh', 'g'), ('ph', 'p'), ('sh', 's'), ('jh', 'j'),
                 ('aa', 'a'), ('ee', 'i'), ('oo', 'u'), ('ou', 'u'), ('ow', 'u'), ('w', 'v'), ('z', 'j'), ('y', 'i'), ('x', 'ks'), ('q', 'k')):
        s = s.replace(a, b)
    s = re.sub(r'(.)\1+', r'\1', s)
    return re.sub(r'(?<=...)[aeiou]+$', '', s)


def words(*names):
    """Search keys: every name, and every name from its second, third… word on, so "nagar" finds "Vidya Nagar"."""
    keys = set()
    for name in names:
        parts = plain(name).split()
        for i in range(len(parts)):
            rest = ' '.join(parts[i:])
            if i == 0 or len(rest) > 2:
                keys.add(rest)
    return sorted(keys)


def _in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def polygons(shape):
    return [shape['coordinates']] if shape['type'] == 'Polygon' else shape['coordinates']


def contains(shape, point):
    x, y = point
    return any(_in_ring(x, y, p[0]) and not any(_in_ring(x, y, hole) for hole in p[1:]) for p in polygons(shape))


def metres_to_edge(shape, point):
    """Distance in metres from a point to the outline of a shape (flat approximation, good for a few kilometres)."""
    from math import cos, hypot, radians
    x, y = point
    kx, ky = 111320 * cos(radians(y)), 110570
    best = float('inf')
    for p in polygons(shape):
        ring = p[0]
        for a, b in zip(ring, ring[1:]):
            ax, ay, bx, by = (a[0] - x) * kx, (a[1] - y) * ky, (b[0] - x) * kx, (b[1] - y) * ky
            dx, dy = bx - ax, by - ay
            t = 0 if not (dx or dy) else max(0, min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
            best = min(best, hypot(ax + t * dx, ay + t * dy))
    return best
