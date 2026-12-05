#!/usr/bin/env python3
"""Make 45-degree print versions of the lid and end cap with built-in fin supports
(Slant 3D style, https://hackaday.com/2024/02/02/an-alternative-orientation-for-3d-printed-enclosures/).

Each part is tilted 45 degrees about the case's Y axis so its outer, visible faces
point up and its open interior points down. Tilted 45 degrees, every flat face of
the box is either vertical or a 45-degree slope, so nothing overhangs; the fins
are only there to hold the part steady on the bed. They stand on the bed and
reach up through the open side to the inside surfaces only, kept GAP away from
the part and joined to it by small teeth (sprues) that snap off. Inside surfaces
aren't seen once the case is assembled.

Usage: python3 angled_print.py   (reads lid_inplace.stl / endcap_inplace.stl,
writes out/angled/lid_45.stl and out/angled/endcap_45.stl)
"""
import numpy as np
import trimesh
from shapely.geometry import Polygon, MultiPolygon, box as sbox
from shapely.ops import unary_union

GAP = 0.35          # fin-to-part clearance (in the fin plane)
TOOTH_W = 1.2       # sprue tooth width along the fin
TOOTH_PITCH = 6.0   # sprue spacing
TOOTH_INTO = 0.15   # teeth sink this far into the part so they fuse
FIN_T = 1.2         # fin thickness
BED_RAIL_H = 1.6    # rail joining the fins' feet on the bed

# case dimensions (from translator_case_v2.scad)
xo0, xj, xjb, xi1 = -11.2, -2.9, -2.1, 108.1
yo0, yo1, yi0, yi1 = -4.4, 70.8, -1.8, 68.2
H, top_t, split = 64.2, 1.4, 52.5

strip_top = 59.8; strip_y0 = 56.9
lid_posts = [(97.5, 2.0), (97.5, 47.0)]
spk_yz = (33.0, 30.5); cap_screws_yz = [(11, 8), (63, 8)]


def lid_tooth_ok(x, y, z):
    # no nubs where other parts sit against the lid:
    if z > H - top_t - 0.8 and -1.0 <= x <= 86.5 and -1.5 <= y <= 57.0:
        return False                      # screen glass seat around the window
    if z > strip_top - 1.0 and 56.0 <= y <= 68.6:
        return False                      # mic strip bosses and mic tubes
    if any((x - px) ** 2 + (y - py) ** 2 < 5.5 ** 2 for px, py in lid_posts):
        return False                      # screw bosses (sit on the tray posts)
    if x < xjb + 2.0:
        return False                      # tab that slides into the end cap
    if z < split + 1.5:
        return False                      # skirt rim / tongue groove (mating)
    return True


def cap_tooth_ok(x, y, z):
    if (y - spk_yz[0]) ** 2 + (z - spk_yz[1]) ** 2 < 23.0 ** 2:
        return False                      # speaker seat and cradle
    if y > 56.5 and 11.0 < z < 34.0:
        return False                      # stylus block, hole, magnet
    if any((y - sy) ** 2 + (z - sz) ** 2 < 5.5 ** 2 for sy, sz in cap_screws_yz):
        return False                      # screw bosses
    if (y - 9.5) ** 2 + (z - 36.5) ** 2 < 4.0 ** 2:
        return False                      # light-pipe tube
    if x > xj - 1.5:
        return False                      # joint rim against the tray (mating)
    return True


PARTS = {
    # name: (in-place stl, tilt about Y in degrees, interior box in place [x0,x1,y0,y1,z0,z1], fin Y positions)
    "lid_45": ("lid_inplace.stl", -45.0,
               [xjb - 1, xi1, yi0, yi1, split - 1, H - top_t], [4, 15, 26, 37, 52, 60, 66], lid_tooth_ok),
    "lid_45_no_inserts": ("/tmp/lid_ni_inplace.stl", -45.0,
               [xjb - 1, xi1, yi0, yi1, split - 1, H - top_t], [4, 15, 26, 37, 52], lid_tooth_ok),
    "endcap_45": ("endcap_inplace.stl", 45.0,
                  [xo0 + 2, xj + 1, yo0 + 2, yo1 - 2, 2, H - 2], [6, 18, 30, 42, 54, 64], cap_tooth_ok),
}


def as_polys(g):
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    return [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon)]


def section_xz(mesh, y):
    """Cross-section of mesh in the plane y = const, as shapely geometry in (x, z)."""
    s = mesh.section(plane_origin=[0, y, 0], plane_normal=[0, 1, 0])
    if s is None:
        return Polygon()
    # to_planar with an explicit frame: local x = world x, local y = world z
    T = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, y], [0, 0, 0, 1]], dtype=float)
    pl, _ = s.to_planar(to_2D=T, check=False)
    return unary_union([p.buffer(0) for p in pl.polygons_full])


def below(geom):
    """Region on or directly below geom, down to z = 0 (union of the quads under each edge)."""
    quads = []
    for p in as_polys(geom):
        for ring in [p.exterior] + list(p.interiors):
            c = list(ring.coords)
            for (x0, z0), (x1, z1) in zip(c[:-1], c[1:]):
                if abs(x1 - x0) < 1e-9:
                    continue
                q = Polygon([(x0, z0), (x1, z1), (x1, 0), (x0, 0)])
                if q.is_valid and q.area > 1e-9:
                    quads.append(q)
    return unary_union(quads + as_polys(geom))


def extrude_xz(geom, y, t):
    """Extrude a shapely (x, z) geometry into a slab of thickness t centred on y."""
    meshes = []
    for p in as_polys(geom):
        if p.area < 0.05:
            continue
        p = p.simplify(0.02).buffer(0)
        if p.is_empty or p.geom_type != "Polygon":
            continue
        m = trimesh.creation.extrude_polygon(p, t)        # in (x, y_local) plane, along +z
        if not m.is_volume:
            m.merge_vertices(); m.update_faces(m.nondegenerate_faces()); m.fix_normals()
        if not m.is_volume:
            print("   (skipped a fin piece that didn't extrude cleanly)")
            continue
        # map local (x, y, z) -> world (x, z_extrude..., ) : local y -> world z, local z -> world y
        M = np.array([[1, 0, 0, 0], [0, 0, 1, y - t / 2], [0, 1, 0, 0], [0, 0, 0, 1]], dtype=float)
        m.apply_transform(M)
        if m.volume < 0:
            m.invert()
        meshes.append(m)
    return meshes


def build(name, src, tilt, cav, fin_ys, tooth_ok):
    part = trimesh.load(src)
    R = trimesh.transformations.rotation_matrix(np.radians(tilt), [0, 1, 0])
    part.apply_transform(R)
    cavity = trimesh.creation.box(bounds=[[cav[0], cav[2], cav[4]], [cav[1], cav[3], cav[5]]])
    cavity.apply_transform(R)
    # sit the part on the bed (z = 0), centred in x
    shift = [-(part.bounds[0][0] + part.bounds[1][0]) / 2, 0, -part.bounds[0][2]]
    part.apply_translation(shift)
    cavity.apply_translation(shift)
    to_inplace = np.linalg.inv(trimesh.transformations.translation_matrix(shift) @ R)

    fins, report = [], []
    feet = []
    for y in fin_ys:
        P = section_xz(part, y)
        C = section_xz(cavity, y)
        if P.is_empty or C.is_empty:
            continue
        under_inside = below(C)                       # columns whose top is an inside surface
        air = below(P).difference(P.buffer(GAP))
        cand = air.intersection(under_inside).intersection(sbox(-1e4, 0, 1e4, 1e4))
        fin2d = unary_union([p for p in as_polys(cand) if p.bounds[1] <= 0.01 and p.area > 2.0])
        if fin2d.is_empty:
            continue
        # sprue teeth bridging the gap from the fin top into the part, inside only
        band = P.buffer(GAP + TOOTH_INTO).difference(P.buffer(-TOOTH_INTO))
        xmin, _, xmax, _ = fin2d.bounds
        strips = unary_union([sbox(x, 0, x + TOOTH_W, 1e4)
                              for x in np.arange(xmin + 1.0, xmax - TOOTH_W, TOOTH_PITCH)])
        teeth = band.intersection(strips).intersection(fin2d.buffer(GAP + 0.3)).intersection(under_inside)
        kept = []
        for tp in as_polys(teeth):
            if tp.area <= 0.05:
                continue
            # where does this tooth touch the part, in the case's own coordinates?
            cx, cz = tp.representative_point().coords[0]
            q = to_inplace @ np.array([cx, y, cz, 1.0])
            if tooth_ok(*q[:3]):
                kept.append(tp)
        teeth = unary_union(kept)
        if not kept:
            report.append(f"fin y={y}: no allowed contact, left out")
            continue
        n_teeth = len(kept)
        # keep only the fin pieces that are held by at least one tooth
        fin2d = unary_union([fp for fp in as_polys(fin2d) if fp.intersects(teeth.buffer(0.05))])
        fins += extrude_xz(unary_union([fin2d, teeth]).buffer(0), y, FIN_T)
        foot = fin2d.intersection(sbox(-1e4, 0, 1e4, 0.05))
        if not foot.is_empty:
            feet.append(foot.bounds)
        report.append(f"fin y={y}: {fin2d.area:.0f} mm2, {n_teeth} teeth")

    body = part
    for f in fins:
        body = body.union(f, engine="manifold")

    # two narrow rails on the bed tying the fins' feet together (where they all overlap in x)
    if len(feet) >= 2:
        x0 = max(b[0] for b in feet); x1 = min(b[2] for b in feet)
        y0, y1 = min(fin_ys) - FIN_T / 2, max(fin_ys) + FIN_T / 2
        for rx in ([x0 + 1.0, x1 - 4.0] if x1 - x0 > 12 else [x0 + 0.5] if x1 - x0 > 3.5 else []):
            rail = trimesh.creation.box(bounds=[[rx, y0, 0], [rx + 3.0, y1, BED_RAIL_H]])
            if rail.intersection(part, engine="manifold").volume < 1e-3:
                body = body.union(rail, engine="manifold")
                report.append(f"bed rail at x {rx:.1f}")
    return body, part, report


if __name__ == "__main__":
    import os
    os.makedirs("out/angled", exist_ok=True)
    for name, (src, tilt, cav, ys, ok) in PARTS.items():
        body, part, rep = build(name, src, tilt, cav, ys, ok)
        body.export(f"out/angled/{name}.stl")
        part.export(f"/tmp/{name}_partonly.stl")
        print(name, "watertight", body.is_watertight, "bodies", len(body.split(only_watertight=False)),
              "size", (body.bounds[1] - body.bounds[0]).round(1).tolist())
        for r in rep:
            print("   ", r)
