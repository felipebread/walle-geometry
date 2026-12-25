"""Turns a Surface_Z into triangles.

Each patch is bounded by four cubic Bezier edges (formats.parse_surface). Its inside is filled as a
bilinearly blended Coons patch of those four curves and sampled on a grid. The game's own fill of
the interior is not decoded, so inside a curved patch this is an approximation.

The grid is as fine as TOLERANCE asks. Per side, the number of cells is the largest that either of
the two opposite edges needs for its polyline to stay within TOLERANCE game units of the true
curve (the chord error of n equal steps of a cubic Bezier is at most max|B''| / (8 n^2), and
|B''| is at most 6 * max(|P0 - 2 T0 + T1|, |T0 - 2 T1 + P1|)), and large enough that a patch whose
four corners are not in one plane (a bilinear "twist", which a quad of two triangles cannot follow)
deviates by no more than TOLERANCE. A patch of straight edges with its corners in one plane is one
quad (2 triangles), so flat ground stays cheap. At most MAX_STEPS cells per side are used.

Texture coordinates: each patch names one per corner (formats.parse_surface, `uv_indices`, in the
order P00, P10, P11, P01). A grid vertex gets the bilinear blend of the four at its (u, v), the same
parameters the Coons fill uses; the game's own interpolation is not decoded.
"""
import math

TOLERANCE = 0.25   # game units; WALL-E's own bounding radius is about 1.3
MAX_STEPS = 64     # cells per side of one patch, at most


def _bezier(p0, t0, t1, p1, s):
    a, b, c, d = (1 - s) ** 3, 3 * s * (1 - s) ** 2, 3 * s * s * (1 - s), s ** 3
    return tuple(a * p0[k] + b * t0[k] + c * t1[k] + d * p1[k] for k in range(3))


def _length(vector):
    return math.sqrt(sum(x * x for x in vector))


def _clamp_steps(steps):
    return max(1, min(MAX_STEPS, steps))


def wanted_edge_steps(curve, tolerance=TOLERANCE):
    """Cells a cubic Bezier edge (P0, T0, T1, P1) needs for its polyline to stay within `tolerance`,
    before the limit of MAX_STEPS."""
    p0, t0, t1, p1 = curve
    bend = max(_length([p0[k] - 2 * t0[k] + t1[k] for k in range(3)]),
               _length([t0[k] - 2 * t1[k] + p1[k] for k in range(3)]))
    return math.ceil(math.sqrt(0.75 * bend / tolerance))


def edge_steps(curve, tolerance=TOLERANCE):
    return _clamp_steps(wanted_edge_steps(curve, tolerance))


def twist(p00, p10, p01, p11):
    """How far the centre of the bilinear patch on four corners lies from the quad of two triangles."""
    return _length([(p00[k] - p10[k] - p01[k] + p11[k]) / 4 for k in range(3)])


class PatchError(ValueError):
    pass


def _curves(points, edges, patch):
    """The four boundary curves as (P0, T0, T1, P1) tuples, oriented bottom and top from left to
    right, left and right from bottom to top. Edges are shared between patches and stored once, so
    each is turned around when its end points say so."""
    try:
        stored = [edges[i] for i in patch["edges"]]
    except IndexError:
        raise PatchError("patch names an edge that does not exist")
    curves = []
    for p0, p1, t0, t1 in stored:
        if max(p0, p1, t0, t1) >= len(points):
            raise PatchError("edge names a point that does not exist")
        curves.append([p0, t0, t1, p1])
    bottom, right, top, left = curves
    corner = {bottom[0], bottom[3]} & {left[0], left[3]}
    if len(corner) != 1:
        raise PatchError("bottom and left edges do not meet")
    p00 = corner.pop()
    if bottom[0] != p00:
        bottom.reverse()
    if left[0] != p00:
        left.reverse()
    if right[0] != bottom[3]:
        right.reverse()
    if top[0] != left[3]:
        top.reverse()
    if right[0] != bottom[3] or top[0] != left[3] or top[3] != right[3]:
        raise PatchError("edges do not form a closed loop")
    return tuple(tuple(points[i] for i in curve) for curve in (bottom, right, top, left))


def patch_steps(curves, tolerance=TOLERANCE):
    """Cells along the bottom and top edges, and along the left and right edges, of a patch."""
    bottom, right, top, left = curves
    across = max(edge_steps(bottom, tolerance), edge_steps(top, tolerance))
    up = max(edge_steps(left, tolerance), edge_steps(right, tolerance))
    flat = _clamp_steps(math.ceil(math.sqrt(twist(bottom[0], bottom[3], top[0], top[3]) / tolerance)))
    return max(across, flat), max(up, flat)


def patch_grid(points, edges, patch, tolerance=TOLERANCE):
    """Vertices (rows from bottom to top), and the cells along u (bottom to top edge) and v of one patch."""
    curves = _curves(points, edges, patch)
    bottom, right, top, left = curves
    steps_u, steps_v = patch_steps(curves, tolerance)
    p00, p10, p01, p11 = bottom[0], bottom[3], top[0], top[3]
    grid = []
    for j in range(steps_v + 1):
        v = j / steps_v
        d0, d1 = _bezier(*left, v), _bezier(*right, v)
        for i in range(steps_u + 1):
            u = i / steps_u
            c0, c1 = _bezier(*bottom, u), _bezier(*top, u)
            grid.append(tuple(
                (1 - v) * c0[k] + v * c1[k] + (1 - u) * d0[k] + u * d1[k]
                - ((1 - u) * (1 - v) * p00[k] + u * (1 - v) * p10[k] + (1 - u) * v * p01[k] + u * v * p11[k])
                for k in range(3)))
    return grid, steps_u, steps_v


def _distance_to_segment(p, a, b):
    ab = [b[k] - a[k] for k in range(3)]
    length2 = sum(x * x for x in ab) or 1e-12
    t = max(0.0, min(1.0, sum((p[k] - a[k]) * ab[k] for k in range(3)) / length2))
    return math.dist(p, [a[k] + t * ab[k] for k in range(3)])


def patch_error(points, edges, patch):
    """What the grid of a patch leaves out, in game units, as (edge error, twist error, capped).

    The edge error is the largest distance between a sampled point of a true Bezier edge and the
    polyline the grid draws for it; the twist error is the patch's twist spread over the cells
    (it falls with the square of the cells per side); `capped` is true when MAX_STEPS stopped a
    side from reaching TOLERANCE by the bound above. For checks of the tessellation."""
    # (a bilinear patch cut into steps_u x steps_v cells has a twist of twist / (steps_u * steps_v) in each)
    curves = _curves(points, edges, patch)
    bottom, right, top, left = curves
    steps_u, steps_v = patch_steps(curves)
    worst = 0.0
    for curve, steps in ((bottom, steps_u), (top, steps_u), (left, steps_v), (right, steps_v)):
        polyline = [_bezier(*curve, i / steps) for i in range(steps + 1)]
        for i in range(steps):
            for sample in range(1, 5):
                point = _bezier(*curve, (i + sample / 5) / steps)
                worst = max(worst, _distance_to_segment(point, polyline[i], polyline[i + 1]))
    twist_error = twist(bottom[0], bottom[3], top[0], top[3]) / (steps_u * steps_v)
    capped = any(wanted_edge_steps(curve) > MAX_STEPS for curve in curves)
    return worst, twist_error, capped


def patch_uvs(surface, patch, steps_u, steps_v):
    """Texture coordinates of a patch's grid vertices (flat u, v pairs, in grid order), or None when
    the surface has no coordinates for it."""
    return _corner_blend(surface.get("uvs"), patch.get("uv_indices"), steps_u, steps_v)


def patch_colours(surface, patch, steps_u, steps_v):
    """Vertex colours of a patch's grid vertices (flat r, g, b values from 0 to 1, in grid order), or None."""
    return _corner_blend(surface.get("colours"), patch.get("colour_indices"), steps_u, steps_v)


def _corner_blend(values, indices, steps_u, steps_v):
    """The values of a patch's four corners, blended over its grid and flattened; None when an index has no value."""
    if not values or indices is None or max(indices) >= len(values):
        return None
    c00, c10, c11, c01 = (values[i] for i in indices)
    out = []
    for j in range(steps_v + 1):
        v = j / steps_v
        for i in range(steps_u + 1):
            u = i / steps_u
            for k in range(len(c00)):
                out.append((1 - u) * (1 - v) * c00[k] + u * (1 - v) * c10[k] + u * v * c11[k] + (1 - u) * v * c01[k])
    return out


def tessellate(surface, max_vertices=65535):
    """Triangles for every patch, split into chunks of at most `max_vertices` vertices (u16 indices).
    Returns (chunks, bad) with chunks = [(positions as flat floats, indices)] and bad = patches skipped."""
    chunks, bad = tessellate_grouped(surface, None, max_vertices)
    return [(chunk[0], chunk[1]) for chunk in chunks], bad


def tessellate_grouped(surface, keys, max_vertices=65535, counts=None, tolerance=TOLERANCE):
    """As tessellate, with the patches ordered by `keys` (one sortable key per patch, or None to keep
    the pack order). Each chunk is (positions, indices, runs, uvs, colours), where runs lists (key, first index,
    index count) for consecutive triangles of one key, and uvs holds a u, v pair per vertex (0, 0 for
    a patch without coordinates) and colours the vertex colours (r, g, b per vertex, 1.0 for a patch without
    any). `counts`, when given, gets those patches added to its
    "patches_without_uvs"."""
    order = range(len(surface["patches"]))
    if keys is not None:
        order = sorted(order, key=lambda number: keys[number])
    chunks, positions, indices, runs, uvs, colours, bad, without_uvs = [], [], [], [], [], [], 0, 0
    for number in order:
        patch = surface["patches"][number]
        try:
            grid, steps_u, steps_v = patch_grid(surface["points"], surface["edges"], patch, tolerance)
        except PatchError:
            bad += 1
            continue
        if len(positions) // 3 + len(grid) > max_vertices:
            chunks.append((positions, indices, runs, uvs, colours))
            positions, indices, runs, uvs, colours = [], [], [], [], []
        base = len(positions) // 3
        for point in grid:
            positions.extend(point)
        corner_uvs = patch_uvs(surface, patch, steps_u, steps_v)
        if corner_uvs is None:
            without_uvs += 1
            corner_uvs = [0.0] * (2 * len(grid))
        uvs.extend(corner_uvs)
        colours.extend(patch_colours(surface, patch, steps_u, steps_v) or [1.0] * (3 * len(grid)))
        row = steps_u + 1
        first = len(indices)
        for j in range(steps_v):
            for i in range(steps_u):
                a = base + j * row + i
                # Same winding as the game's meshes (clockwise seen from the side the viewer calls the
                # front); the viewer draws both sides, so a surface turned the other way still shows.
                indices.extend((a, a + row, a + 1, a + 1, a + row, a + row + 1))
        key = None if keys is None else keys[number]
        if runs and runs[-1][0] == key:
            runs[-1][2] += len(indices) - first
        else:
            runs.append([key, first, len(indices) - first])
    if indices:
        chunks.append((positions, indices, runs, uvs, colours))
    if counts is not None:
        counts["patches_without_uvs"] = counts.get("patches_without_uvs", 0) + without_uvs
    return [(p, i, [tuple(run) for run in r], t, c) for p, i, r, t, c in chunks], bad
