"""What each car looks like once restyle.py is done with it. Outlines are given as seen straight on: front and rear in
(x, z), sides in (y, z), tops in (x, y); left halves are mirrored."""
import numpy as np
from shapely import affinity, contains_xy
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from carlib import PARTS, SURF, ZONES
from restyle import Body, Feature, Shop, Skin, cookie, drop, rounded, split, wheel


def surf(a):
    return a[:, 0, 7].astype(int)


def is_part(a, *names):
    return np.isin(a[:, 0, 6], [PARTS.index(n) for n in names])


def is_surf(a, *names):
    return np.isin(a[:, 0, 7], [SURF.index(n) for n in names])


def bump(v, lo, peak, hi):
    """0 at lo and hi, 1 at peak, smooth in between."""
    t = np.where(v < peak, (v - lo) / (peak - lo), (hi - v) / (hi - peak))
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def both(skin, points, r=0.008):
    return [rounded(skin.draw(points), r), rounded(skin.draw([(-x, z) for x, z in points]), r)]


def whole(skin, points, r=0.008):
    """An outline that crosses the middle: the left half, top to bottom, then its mirror image."""
    return rounded(skin.draw(points + [(-x, z) for x, z in reversed(points)]), r)


def curve(points, rounds=4):
    """A closed smooth outline drawn round a few points (corner cutting)."""
    p = np.array(points, float)
    for _ in range(rounds):
        q = np.roll(p, -1, 0)
        p = np.stack([p * 0.75 + q * 0.25, p * 0.25 + q * 0.75], 1).reshape(-1, 2)
    return p


def whole_flat(points):
    """The same for a view from the top, as plain points."""
    return points + [(-x, y) for x, y in reversed(points) if x]


def bars(shape, pitch, thick, angle=0):
    if shape.is_empty:
        return shape
    x0, y0, x1, y1 = shape.bounds
    g = [box(x0 - 1, y, x1 + 1, y + thick) for y in np.arange(y0 + pitch * 0.6, y1, pitch)]
    return affinity.rotate(unary_union(g), angle, origin=shape.centroid).intersection(shape)


def lens(g, depth=0.022, rim=0.011):
    """A lamp unit: a lit frame round a reflector with a lit projector in the middle."""
    x0, y0, x1, y1 = g.bounds
    eye = g.centroid.buffer(min(x1 - x0, y1 - y0) * 0.21)
    return [(g.difference(g.buffer(-rim)), depth, 'head', 'head'), (g.buffer(-rim).difference(eye), depth + 0.012, 'mirror', 'head'), (eye, depth, 'head', 'head')]


def new_end(soup, view, part, axis, lo, hi, design, good=None, also=None, trim=lambda skin, region: region, top=9, **kw):
    """Replace a bumper with everything in it. `also`: more triangles to remove; `trim`: corrects the outline;
    `top`: height above which the old one stays."""
    split(soup, 2, top, lambda a: is_part(a, part))
    body = Body(soup)
    mine = is_part(body.a, part) & (middle(body.a)[:, 2] < top)
    skin = Skin(body, view, lo, hi, good or (lambda a: is_surf(a, 'paint') | is_part(a, part) & is_surf(a, 'glass')), axis=axis, **kw)
    region = trim(skin, skin.region(mine))
    drop(soup, lambda a: (is_part(a, part) | also(a) if also else is_part(a, part)) & (middle(a)[:, 2] < top))
    shop = Shop(skin, part)
    design(skin, region, shop)
    shop.into(soup)


def patch(soup, view, area, lo, hi, part, design, good=None, deep=0.05, **kw):
    """Replace an area of a flat view, for example to close a vent, and draw on it."""
    body = Body(soup)
    skin = Skin(body, view, lo, hi, good or (lambda a: is_surf(a, 'paint', 'glass')), **{'clear': 3, 'fair': 0.01, **kw})
    area = skin.draw(area)
    cookie(soup, skin, area, deep)
    shop = Shop(skin, part)
    design(skin, area, shop)
    shop.into(soup)


def middle(a):
    return a[:, :, :3].mean(1)


def bulwark(soup):
    def nose(s, region, shop):
        band = whole(s, [(0, 0.600), (0.62, 0.606), (0.80, 0.640), (0.815, 0.590), (0.74, 0.535), (0.60, 0.505), (0, 0.495)], 0.012)
        lamps, blocks = [], []
        for g in both(s, [(0.47, 0.588), (0.595, 0.590), (0.605, 0.526), (0.48, 0.522)], 0.01) + both(s, [(0.625, 0.594), (0.765, 0.616), (0.755, 0.560), (0.64, 0.534)], 0.01):
            lamps += lens(g)
            blocks.append((g.buffer(0.010), 0.028, 'trim'))
        clear = band.difference(unary_union([g.buffer(0.016) for g, *_ in lamps]))
        slats = [(bars(clear.buffer(-0.006), 0.022, 0.007), 0.035, 'metal')]
        mouth = whole(s, [(0, 0.415), (0.46, 0.405), (0.55, 0.29), (0.50, 0.262), (0, 0.255)], 0.015)
        ducts = both(s, [(0.64, 0.42), (0.82, 0.44), (0.83, 0.33), (0.70, 0.285), (0.66, 0.30)], 0.014)
        shop.panel(region, [
            Feature(band, 0.055, 'dark', 'trim', blocks + lamps + slats),
            Feature(mouth, 0.07, 'dark', 'trim', [(bars(mouth.buffer(-0.006), 0.034, 0.008), 0.03, 'trim')]),
            *[Feature(d, 0.06, 'dark', 'trim', [(bars(d.buffer(-0.005), 0.04, 0.009, 12), 0.02, 'trim')]) for d in ducts],
        ])

    def tail(s, region, shop):
        panel = whole(s, [(0, 0.875), (0.70, 0.872), (0.80, 0.85), (0.77, 0.745), (0, 0.735)], 0.014)
        lamps = []
        for m in (1, -1):
            upper = s.draw([(m * x, z) for x, z in [(0.27, 0.853), (0.70, 0.850), (0.775, 0.836), (0.755, 0.765), (0.42, 0.757), (0.43, 0.780), (0.728, 0.786), (0.735, 0.822), (0.69, 0.829), (0.275, 0.832)]])
            lamps.append((rounded(upper, 0.003), 0.012, 'tail', 'tail'))
        plate = whole(s, [(0, 0.665), (0.265, 0.665), (0.245, 0.535), (0, 0.535)], 0.012)
        low = whole(s, [(0, 0.44), (0.60, 0.44), (0.80, 0.50), (0.84, 0.44), (0.80, 0.18), (0, 0.18)], 0.012)
        pipes = both(s, [(0.46, 0.355), (0.66, 0.365), (0.68, 0.275), (0.48, 0.265)], 0.03)
        fins = [s.draw([(x - 0.006, 0.33), (x + 0.006, 0.33), (x + 0.006, 0.215), (x - 0.006, 0.215)]) for x in np.linspace(-0.32, 0.32, 6)]
        shop.panel(region, [
            Feature(panel, 0.03, 'trim', 'trim', lamps),
            Feature(plate, 0.018, 'paint', 'paint'),
            Feature(low, 0.05, 'trim', 'trim', [(p.difference(p.buffer(-0.012)), 0.0, 'metal') for p in pipes] + [(p.buffer(-0.012), 0.045, 'dark') for p in pipes] + [(f, 0.0, 'trim') for f in fins]),
        ])

    push = lambda p: -0.13 * bump(p[..., 2], 0.40, 0.605, 0.80) * np.clip(1.25 - (np.abs(p[..., 0]) / 0.85) ** 4, 0, 1) * np.clip((-1.96 - p[..., 1]) / 0.12, 0, 1)
    new_end(soup, 'front', 'bumperF', 1.0, (-1.35, 0.10), (1.35, 1.10), nose, bend=push, fair=0.02, clear=4)

    def outline(s, region):
        low = whole(s, [(0, 0.62), (0.80, 0.62), (0.86, 0.45), (0.80, 0.205), (0, 0.205)], 0.01)
        return rounded(region.union(low).intersection(s.below(0.921)), 0.004)

    # Close the wings where the old lamps reached up into them.
    for m, S in ((1, 'L'), (-1, 'R')):
        lobe = [(m * x, y) for x, y in [(0.54, -1.80), (0.64, -1.855), (0.79, -1.835), (0.855, -1.76), (0.868, -1.62), (0.862, -1.47), (0.80, -1.455), (0.68, -1.545), (0.61, -1.69)]]
        patch(soup, 'top', lobe, (m * 0.70 - 0.28, -2.0), (m * 0.70 + 0.28, -1.30), f'fenderF{S}', lambda s, area, shop: shop.panel(area, [], skirt=0), deep=0.04, fair=0.004, clear=2,
              good=lambda a: is_surf(a, 'paint') & ~contains_xy(Polygon(lobe), *middle(a)[:, :2].T))

    old = lambda a: (middle(a)[:, 1] > 1.85) & (middle(a)[:, 2] < 0.62) & (np.abs(middle(a)[:, 0]) < 0.84) & ~is_surf(a, 'paint')
    new_end(soup, 'rear', 'bumperR', 1.0, (-1.35, 0.10), (1.35, 1.20), tail, fair=0.012, also=old, trim=outline, top=0.92)

    for side in ('left', 'right'):
        m = 1 if side == 'left' else -1
        S = side[0].upper()
        # The slanted vent behind the front wheel goes; two short gills take its place.
        def gills(s, area, shop):
            holes = [rounded(s.draw([(y, 0.70), (y + 0.032, 0.70), (y + 0.062, 0.56), (y + 0.030, 0.56)]), 0.006) for y in (-0.78, -0.71, -0.64)]
            shop.panel(area, [Feature(g, 0.025, 'dark', 'trim') for g in holes], skirt=0)
        vent = [(-1.10, 0.815), (-0.52, 0.815), (-0.505, 0.60), (-0.505, 0.395), (-0.68, 0.395)]
        patch(soup, side, vent, (-1.16, 0.34), (-0.44, 0.87), f'fenderF{S}', gills)

        # A broad pillar with a small upright window instead of the long pointed one.
        def pillar(s, area, shop):
            window = rounded(s.draw([(0.815, 0.975), (0.835, 1.135), (0.93, 1.125), (1.09, 1.055), (1.045, 1.0)]), 0.012)
            shop.panel(area, [Feature(window, 0.012, 'glass', 'trim', zone='side')], skirt=0)
        quarter = [(0.765, 1.165), (0.94, 1.158), (1.29, 1.08), (1.46, 0.99), (1.46, 0.90), (1.16, 0.75), (0.93, 0.72), (0.865, 0.78), (0.845, 0.88), (0.765, 0.935)]
        patch(soup, side, quarter, (0.66, -0.14), (1.60, 0.68), f'quarter{S}', pillar, lean=0.7, deep=0.12, fair=0.02)

    # Two long nostrils on the bonnet instead of the single wide vent.
    def hood(s, area, shop):
        holes = [rounded(Polygon([(m * 0.15, -1.66), (m * 0.25, -1.62), (m * 0.27, -1.24), (m * 0.20, -1.24)]), 0.012) for m in (1, -1)]
        shop.panel(area, [Feature(g, 0.03, 'dark', 'trim', [(bars(g.buffer(-0.004), 0.05, 0.012), 0.006, 'trim')]) for g in holes], skirt=0)
    scoop = [(-0.30, -1.70), (0, -1.79), (0.30, -1.70), (0.30, -1.20), (-0.30, -1.20)]
    patch(soup, 'top', scoop, (-0.45, -1.88), (0.45, -1.05), 'hood', hood)

    wheel(soup, spokes=5, lip=0.128, dish=0.085, foot=0.034, tip=0.030)


def norda(soup):
    def nose(s, region, shop):
        mouth = whole(s, [(0, 0.415), (0.34, 0.415), (0.45, 0.385), (0.42, 0.290), (0, 0.262)], 0.02)
        sides = both(s, [(0.565, 0.405), (0.80, 0.430), (0.805, 0.350), (0.60, 0.300)], 0.014)
        shop.panel(region, [Feature(g, 0.07, 'dark', 'trim', [(bars(g.buffer(-0.006), 0.034, 0.008), 0.03, 'trim')]) for g in (mouth, *sides)])

    def tail(s, region, shop):
        # One line of light across the whole tail: a thin blade in the middle that widens into wedges at the corners.
        strip = whole(s, [(0, 0.698), (0.40, 0.704), (0.66, 0.716), (0.846, 0.722), (0.826, 0.640), (0.74, 0.652), (0.56, 0.674), (0.36, 0.681), (0, 0.680)], 0.005)
        light = Feature(rounded(strip.buffer(0.011), 0.008), 0.022, 'trim', 'trim', [(strip, 0.004, 'tail', 'tail')], zone='tail')
        plate = whole(s, [(0, 0.56), (0.265, 0.56), (0.245, 0.43), (0, 0.43)], 0.012)
        low = whole(s, [(0, 0.355), (0.52, 0.355), (0.74, 0.40), (0.76, 0.33), (0.69, 0.20), (0, 0.18)], 0.012)
        pipes = both(s, [(0.36, 0.325), (0.54, 0.325), (0.50, 0.255), (0.38, 0.255)], 0.012)
        shop.panel(region, [light, Feature(plate, 0.016, 'paint', 'paint'),
                            Feature(low, 0.045, 'trim', 'trim', [(p.difference(p.buffer(-0.011)), 0.0, 'metal') for p in pipes] + [(p.buffer(-0.011), 0.04, 'dark') for p in pipes])])

    paint = lambda a: is_surf(a, 'paint')
    push = lambda p: -0.05 * bump(p[..., 2], 0.34, 0.47, 0.57) * bump(np.minimum(np.abs(p[..., 0]), 0.62), -0.62, 0.0, 0.62) ** 0.5

    # Long teardrop lamps under clear covers. They fill the openings of the old round ones, so the wings keep their curve.
    drop(soup, lambda a: np.isin(a[:, 0, 8], [ZONES.index('headL'), ZONES.index('headR')]) | is_part(a, 'bumperF') & ~paint(a) & (middle(a)[:, 2] > 0.56))
    new_end(soup, 'front', 'bumperF', 1.0, (-1.35, 0.08), (1.35, 1.10), nose, good=paint, bend=push, fair=0.02, clear=4)
    new_end(soup, 'rear', 'bumperR', 0.9, (-1.40, 0.08), (1.40, 1.10), tail, good=paint, fair=0.02, clear=4,
            trim=lambda s, g: rounded(g.union(whole(s, [(0, 0.40), (0.76, 0.40), (0.72, 0.235), (0, 0.215)], 0.01)), 0.004))
    for m, S in ((1, 'L'), (-1, 'R')):
        side = lambda points: Polygon([(m * x, y) for x, y in points])
        shape = side(curve([(0.550, -1.91), (0.570, -2.03), (0.69, -2.03), (0.81, -1.91), (0.862, -1.70), (0.855, -1.50), (0.80, -1.53), (0.68, -1.70)]))
        old = affinity.rotate(affinity.scale(Point(m * 0.700, -1.775).buffer(1), 0.140, 0.205), -18 * m)

        def lamp(s, area, shop):
            inside = []
            for x, y, k in ((0.645, -1.885, 1.0), (0.745, -1.755, 0.85)):
                bowl = affinity.scale(Point(m * x, y).buffer(1), 0.047 * k, 0.062 * k)
                inside += [(bowl.difference(affinity.scale(bowl, 0.86, 0.86)), 0.022, 'metal'), (affinity.scale(bowl, 0.86, 0.86).difference(affinity.scale(bowl, 0.5, 0.5)), 0.040, 'mirror', 'head'),
                           (affinity.scale(bowl, 0.5, 0.5), 0.026, 'head', 'head')]
            # The daytime light follows the outer edge from the nose to the tip.
            line = shape.buffer(-0.010).difference(shape.buffer(-0.020)).intersection(side([(0.60, -2.05), (0.95, -2.05), (0.95, -1.45), (0.84, -1.45), (0.79, -1.75), (0.70, -1.90)]))
            shop.panel(area, [Feature(shape, 0.050, 'dark', 'trim', inside + [(line, 0.012, 'head', 'head')], glass=0.001, zone='head')], skirt=0)
        wing = unary_union([old, shape.buffer(0.012)])
        patch(soup, 'top', list(wing.exterior.coords)[:-1], (m * 0.705 - 0.24, -2.10), (m * 0.705 + 0.24, -1.40), f'fenderF{S}', lamp, good=paint, deep=0.04, fair=0.005, clear=2)

    # A black mesh panel under the rear window instead of the slats.
    def lid(s, area, shop):
        g = rounded(s.draw([(-0.33, 1.66), (0.33, 1.66), (0.25, 1.86), (-0.25, 1.86)]), 0.012)
        shop.panel(area, [Feature(g, 0.02, 'dark', 'trim', [(bars(g.buffer(-0.004), 0.028, 0.010), 0.006, 'trim')])], skirt=0)
    # Its rim is what is left of the old lid, which ends in a curve along the tail.
    rim = whole_flat([(0, 1.625), (0.44, 1.65), (0.50, 1.70), (0.50, 1.91), (0.44, 1.955), (0.32, 1.995), (0, 2.025)])
    patch(soup, 'top', rim, (-0.62, 1.50), (0.62, 2.08), 'hatch', lid, deep=0.16, fair=0.005, clear=1,
          good=lambda a: is_surf(a, 'paint', 'glass') & ~is_part(a, 'bumperR') & ~contains_xy(Polygon(rim), *middle(a)[:, :2].T))

    for side in ('left', 'right'):
        S = side[0].upper()
        # The window ends in a kink above the rear wheel instead of running to a long point.
        def pillar(s, area, shop):
            window = rounded(s.draw([(0.505, 0.905), (0.505, 1.150), (0.68, 1.118), (0.90, 1.035), (0.80, 0.912)]), 0.012)
            shop.panel(area, [Feature(window, 0.010, 'glass', 'trim', zone='side')], skirt=0)
        patch(soup, side, [(0.485, 1.18), (0.75, 1.135), (1.0, 1.065), (1.17, 0.97), (1.16, 0.895), (1.02, 0.875), (0.485, 0.868)],
              (0.38, 0.12), (1.30, 0.90), f'quarter{S}', pillar, lean=0.5, deep=0.10, fair=0.01, good=lambda a: is_surf(a, 'paint', 'glass'))

        # An air intake in the haunch.
        def intake(s, area, shop):
            g = rounded(s.draw([(0.60, 0.715), (0.75, 0.735), (0.71, 0.52), (0.655, 0.50)]), 0.01)
            shop.panel(area, [Feature(g, 0.035, 'dark', 'trim', [(bars(g.buffer(-0.005), 0.05, 0.010), 0.008, 'trim')])], skirt=0)
        patch(soup, side, [(0.56, 0.76), (0.80, 0.78), (0.76, 0.47), (0.60, 0.46)], (0.50, 0.40), (0.86, 0.84), f'quarter{S}', intake)
    wheel(soup, spokes=5, lip=0.128, dish=0.070, foot=0.020, tip=0.013, split=0.22)


def pip(soup):
    def nose(s, region, shop):
        band = whole(s, [(0, 0.655), (0.70, 0.668), (0.775, 0.625), (0.74, 0.575), (0, 0.565)], 0.012)
        lamps, units = [], both(s, [(0.43, 0.650), (0.70, 0.656), (0.755, 0.622), (0.725, 0.585), (0.45, 0.578)], 0.012)
        for g in units:
            lamps += lens(g, 0.012, 0.010)
        mouth = whole(s, [(0, 0.485), (0.36, 0.485), (0.47, 0.40), (0.42, 0.265), (0, 0.255)], 0.015)
        fogs = both(s, [(0.655 + 0.058 * np.cos(t), 0.365 + 0.058 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 29)[:-1]], 0.004)
        clear = band.difference(unary_union([g.buffer(0.02) for g in units]))
        shop.panel(region, [
            Feature(band, 0.03, 'dark', 'trim', lamps + [(bars(clear.buffer(-0.004), 0.026, 0.008), 0.012, 'trim')]),
            Feature(mouth, 0.06, 'dark', 'trim', [(bars(mouth.buffer(-0.005), 0.036, 0.009), 0.02, 'trim')]),
            *[Feature(g, 0.03, 'dark', 'trim', [(g.buffer(-0.016), 0.012, 'white')]) for g in fogs],
        ])

    def tail(s, region, shop):
        low = whole(s, [(0, 0.40), (0.42, 0.40), (0.55, 0.36), (0.60, 0.21), (0, 0.20)], 0.012)
        pipes = both(s, [(0.055 + 0.038 * np.cos(t), 0.325 + 0.038 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 25)[:-1]], 0.002)
        marks = both(s, [(0.50, 0.485), (0.74, 0.492), (0.74, 0.468), (0.52, 0.460)], 0.005)
        shop.panel(region, [Feature(low, 0.04, 'trim', 'trim', [(p.difference(p.buffer(-0.009)), 0.0, 'metal') for p in pipes] + [(p.buffer(-0.009), 0.035, 'dark') for p in pipes]),
                            *[Feature(g, 0.006, 'tail', 'trim') for g in marks]])

    paint = lambda a: is_surf(a, 'paint')
    split(soup, 2, 0.672, lambda a: is_part(a, 'hood'))
    lead = lambda a: is_part(a, 'hood') & (middle(a)[:, 2] < 0.672)
    new_end(soup, 'front', 'bumperF', 0.9, (-1.35, 0.08), (1.35, 1.10), nose, good=paint, also=lead, fair=0.035, clear=4,
            trim=lambda s, g: rounded(g.union(whole(s, [(0, 0.669), (0.62, 0.669), (0.62, 0.50), (0, 0.50)], 0.002)), 0.003))
    new_end(soup, 'rear', 'bumperR', 0.9, (-1.35, 0.08), (1.35, 1.10), tail, good=paint, fair=0.03, clear=3,
            trim=lambda s, g: rounded(g.union(whole(s, [(0, 0.42), (0.62, 0.42), (0.62, 0.255), (0, 0.235)], 0.01)).difference(s.below(0.232)), 0.004))

    # The tall lamps beside the rear window shrink to a square unit under a black pillar.
    for m, S in ((1, 'L'), (-1, 'R')):
        body = Body(soup)
        lamp = lambda a: is_surf(a, 'tail') & is_part(a, f'quarter{S}')
        skin = Skin(body, 'rear', (0.25 if m > 0 else -1.15, 0.6), (1.15 if m > 0 else -0.25, 1.6), lambda a: is_surf(a, 'tail', 'paint'), axis=0.9, clear=0, fair=0.04)
        region = skin.region(lamp(body.a))
        drop(soup, lamp)
        shop = Shop(skin, f'quarter{S}')
        unit = region.intersection(skin.below(1.035)).buffer(-0.010)
        cover = region.difference(skin.below(1.055)).buffer(-0.004)
        ring = unit.buffer(-0.010)
        shop.panel(region, [Feature(unit, 0.02, 'trim', 'trim', [(ring.difference(ring.buffer(-0.020)), 0.004, 'tail', 'tail'), (bars(ring.buffer(-0.028), 0.05, 0.022), 0.008, 'tail', 'tail')]),
                            Feature(cover, 0.004, 'trim', 'trim')])
        shop.into(soup)

    for side in ('left', 'right'):
        S = side[0].upper()
        def pillar(s, area, shop):
            window = rounded(s.draw([(0.725, 0.985), (0.725, 1.385), (1.06, 1.385), (1.30, 1.19), (1.17, 1.005)]), 0.018)
            shop.panel(area, [Feature(window, 0.008, 'glass', 'trim', zone='side')], skirt=0)
        patch(soup, side, [(0.70, 1.405), (1.405, 1.402), (1.605, 1.02), (1.60, 1.002), (0.70, 0.958)], (0.62, 0.86), (1.70, 1.46), f'quarter{S}', pillar,
              good=lambda a: is_surf(a, 'paint', 'glass'), clear=1, deep=0.04)
    wheel(soup, spokes=8, lip=0.092, dish=0.075, foot=0.017, tip=0.015, twist=0.25)


def massif(soup):
    def nose(s, region, shop):
        grille = whole(s, [(0, 0.850), (0.485, 0.852), (0.505, 0.800), (0.46, 0.715), (0, 0.705)], 0.014)
        # The lamps fill the openings of the old ones, so that no outline is left around them.
        lamps = both(s, [(0.555, 0.862), (0.66, 0.873), (0.80, 0.881), (0.850, 0.890), (0.869, 0.872), (0.867, 0.79), (0.848, 0.738), (0.80, 0.724), (0.72, 0.738), (0.57, 0.782)], 0.012)
        brows = both(s, [(0.50, 0.91), (0.88, 0.91), (0.88, 0.76), (0.845, 0.76), (0.835, 0.858), (0.50, 0.838)], 0.002)
        units = []
        for g, brow, m in zip(lamps, brows, (1, -1)):
            inside = [(g.buffer(-0.009).difference(g.buffer(-0.021)).intersection(brow), 0.010, 'head', 'head')]
            for x, z in ((0.655, 0.812), (0.765, 0.808)):
                block = rounded(s.draw([(m * (x - 0.038), z + 0.028), (m * (x + 0.038), z + 0.031), (m * (x + 0.032), z - 0.028), (m * (x - 0.032), z - 0.026)]), 0.012)
                inside += [(block.difference(block.buffer(-0.006)), 0.016, 'metal'), (block.buffer(-0.006).difference(block.buffer(-0.017)), 0.030, 'mirror', 'head'), (block.buffer(-0.017), 0.020, 'head', 'head')]
            units.append(Feature(g, 0.045, 'dark', 'trim', inside, glass=0.001, zone='head'))
        mouth = whole(s, [(0, 0.640), (0.43, 0.640), (0.50, 0.565), (0.44, 0.500), (0, 0.495)], 0.016)
        ducts = both(s, [(0.62, 0.690), (0.80, 0.700), (0.83, 0.52), (0.77, 0.485), (0.66, 0.50)], 0.014)
        blade = whole(s, [(0, 0.795), (0.49, 0.800), (0.485, 0.765), (0, 0.760)], 0.004)
        shop.panel(region, [
            Feature(grille, 0.05, 'dark', 'trim', [(bars(grille.buffer(-0.006).difference(blade.buffer(0.004)), 0.024, 0.009), 0.022, 'trim'), (blade, 0.004, 'metal')]),
            Feature(mouth, 0.05, 'dark', 'trim', [(bars(mouth.buffer(-0.006), 0.036, 0.012), 0.02, 'trim')]),
            *units,
            *[Feature(g, 0.04, 'dark', 'trim', [(bars(g.buffer(-0.005), 0.055, 0.014), 0.014, 'trim')]) for g in ducts],
        ])

    def tail(s, region, shop):
        marks = both(s, [(0.52, 0.605), (0.78, 0.610), (0.78, 0.585), (0.54, 0.580)], 0.005)
        shop.panel(region, [Feature(g, 0.006, 'tail', 'trim') for g in marks])

    paint = lambda a: is_surf(a, 'paint')
    # Without the crease under the old lamps.
    bare = lambda a: paint(a) & ~(is_part(a, 'bumperF') & (np.abs(middle(a)[:, 2] - 0.70) < 0.08))
    new_end(soup, 'front', 'bumperF', 1.1, (-1.35, 0.05), (1.35, 1.25), nose, good=bare, fair=0.025, clear=3,
            trim=lambda s, g: unary_union([g, *both(s, [(0.70, 0.735), (0.81, 0.735), (0.81, 0.680), (0.70, 0.680)], 0.002)]))
    new_end(soup, 'rear', 'bumperR', 1.1, (-1.35, 0.05), (1.35, 1.25), tail, good=paint, fair=0.025, clear=3)

    # Slim tail lamps along the top edge of the old ones.
    for m, S in ((1, 'L'), (-1, 'R')):
        body = Body(soup)
        lamp = lambda a: is_surf(a, 'tail') & is_part(a, 'hatch', f'quarter{S}') & (middle(a)[:, 0] * m > 0.2) & (middle(a)[:, 2] < 1.2)
        skin = Skin(body, 'rear', (0.05 if m > 0 else -1.25, 0.7), (1.25 if m > 0 else -0.05, 1.35), lambda a: is_surf(a, 'tail', 'paint'), axis=1.1, clear=1, fair=0.01)
        region = skin.region(lamp(body.a))
        drop(soup, lamp)
        shop = Shop(skin, lambda c: 'hatch' if abs(c[0]) < 0.71 else f'quarter{S}')
        shape = region.buffer(-0.008)
        upper = shape.difference(skin.below(1.030))
        shop.panel(region, [Feature(upper, 0.02, 'trim', 'trim', [(upper.buffer(-0.008).difference(upper.buffer(-0.022)), 0.003, 'tail', 'tail')])])
        shop.into(soup)

    for side in ('left', 'right'):
        S = side[0].upper()
        patch(soup, side, [(1.12, 1.57), (1.52, 1.57), (1.74, 1.36), (1.64, 1.24), (1.33, 1.155), (1.20, 1.15)], (1.02, 1.05), (1.80, 1.63), f'quarter{S}',
              lambda s, area, shop: shop.panel(area, [], skirt=0), good=paint, fair=0.03, deep=0.07)
    wheel(soup, spokes=6, lip=0.108, dish=0.080, foot=0.030, tip=0.036)


def new_face(soup, view, outline, reach, axis, design):
    """For the cars that only drive in traffic: replace what lies within an outline at one end of the car."""
    skin = Skin(Body(soup), view, (-1.35, 0.1), (1.35, 1.4), lambda a: is_surf(a, 'paint'), axis=axis, clear=2, fair=0.03, step=0.015)
    region = whole(skin, outline, 0.01)
    x, zs = max(p[0] for p in outline), [p[1] for p in outline]
    drop(soup, lambda a: (middle(a)[:, 1] * (1 if view == 'rear' else -1) > reach) & (np.abs(middle(a)[:, 0]) < x) & (middle(a)[:, 2] > min(zs)) & (middle(a)[:, 2] < max(zs)))
    shop = Shop(skin, 'body')
    design(skin, region, shop)
    shop.into(soup)


def classic(soup):
    # No mirrors on the wings and no badge on the rear pillar.
    c = middle
    drop(soup, lambda a: (c(a)[:, 1] < -1.4) & (c(a)[:, 2] > 0.82) & (np.abs(c(a)[:, 0]) > 0.5) & ~is_surf(a, 'paint'))
    drop(soup, lambda a: (np.abs(c(a)[:, 1] - 1.08) < 0.09) & (np.abs(c(a)[:, 2] - 1.03) < 0.09) & is_surf(a, 'metal'))

    def nose(s, region, shop):
        lamps = both(s, [(0.47, 0.715), (0.74, 0.715), (0.74, 0.560), (0.47, 0.560)], 0.01)
        grille = whole(s, [(0, 0.715), (0.44, 0.715), (0.44, 0.560), (0, 0.560)], 0.006)
        shop.panel(region, [Feature(region.buffer(-0.012), 0.03, 'trim', 'metal', [(g, 0.012, 'head') for g in lamps] + [(bars(grille, 0.040, 0.014), 0.012, 'metal')])], 'metal')

    def tail(s, region, shop):
        lamps = both(s, [(0.36, 0.785), (0.74, 0.785), (0.74, 0.665), (0.36, 0.665)], 0.01)
        shop.panel(region, [Feature(region.buffer(-0.012), 0.02, 'trim', 'metal', [(g, 0.008, 'tail') for g in lamps])], 'metal')

    new_face(soup, 'front', [(0, 0.752), (0.775, 0.752), (0.775, 0.525), (0, 0.525)], 1.95, 1.0, nose)
    new_face(soup, 'rear', [(0, 0.855), (0.775, 0.855), (0.775, 0.600), (0, 0.600)], 1.90, 1.0, tail)
    for side in ('left', 'right'):
        patch(soup, side, [(0.60, 1.285), (0.90, 1.275), (0.91, 1.22), (0.80, 1.03), (0.66, 0.935), (0.56, 0.915)], (0.45, 0.80), (1.05, 1.36), 'body',
              lambda s, area, shop: shop.panel(area, [], skirt=0), good=lambda a: is_surf(a, 'paint'), deep=0.06, fair=0.02)


def camper(soup):
    def nose(s, region, shop):
        lamps = both(s, [(0.56, 0.695), (0.75, 0.695), (0.75, 0.610), (0.56, 0.610)], 0.008) + both(s, [(0.56, 0.590), (0.75, 0.590), (0.75, 0.505), (0.56, 0.505)], 0.008)
        grille = whole(s, [(0, 0.695), (0.50, 0.695), (0.50, 0.505), (0, 0.505)], 0.006)
        shop.panel(region, [Feature(region.buffer(-0.014), 0.03, 'trim', 'metal', [(g, 0.012, 'head') for g in lamps] + [(bars(grille, 0.062, 0.030), 0.012, 'metal')])], 'metal')

    new_face(soup, 'front', [(0, 0.725), (0.80, 0.725), (0.80, 0.475), (0, 0.475)], 2.70, 2.0, nose)

    # Upright tail lamps, one block of light each.
    skin = Skin(Body(soup), 'rear', (-1.0, 0.3), (1.0, 1.2), lambda a: is_surf(a, 'paint'), axis=1.0, clear=2, fair=0.03, step=0.015)
    drop(soup, lambda a: (middle(a)[:, 1] > 2.3) & (np.abs(middle(a)[:, 0]) > 0.65) & (np.abs(middle(a)[:, 2] - 0.77) < 0.17) & ~is_surf(a, 'paint'))
    shop = Shop(skin, 'body')
    for area in both(skin, [(0.66, 0.93), (0.83, 0.93), (0.83, 0.60), (0.66, 0.60)], 0.02):
        cookie(soup, skin, area.buffer(-0.004), 0.08)
        shop.panel(area, [Feature(area.buffer(-0.008), 0.01, 'trim', 'trim', [(area.buffer(-0.02), 0.004, 'tail')])], 'trim')
    shop.into(soup)

    # The sills lose their thin dark strips, which the light version would turn into shards.
    a = np.array(soup['car'], float).reshape(-1, 3, 9)
    sill = (np.abs(middle(a)[:, 0]) > 0.7) & (middle(a)[:, 2] < 0.62) & (np.abs(middle(a)[:, 1]) < 2.4) & (is_surf(a, 'trim') | is_surf(a, 'metal'))
    a[sill, :, 7] = SURF.index('paint')
    soup['car'] = a.reshape(-1, 9)


DESIGNS = {'bulwark': bulwark, 'norda': norda, 'pip': pip, 'massif': massif, 'classic': classic, 'camper': camper}
