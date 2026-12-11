"""Day Two app icon, drawn as SVG in the manner of Kamisaka Sekka's "Kairo" (Sea Route) designs:
flat colour on cream paper, Rimpa waves drawn as banded ink lines that end in spirals, a terracotta sail.

Waves are centre-lines rendered as stacked strokes (wide teal, narrower cream, narrower teal…), which
gives the parallel banding of the woodblock waves for free. A light displacement filter roughens edges
like a hand-cut block, and a grain filter prints the paper.

    icon(concept)  -> SVG string, 1024 x 1024, full bleed (iOS rounds the corners itself)
"""
import math

# Palette sampled from the reference prints (design/inspiration/japanese-prints)
PAPER = '#EFE3C3'   # the cream ground
SKY = '#D8A291'     # dusty pink sky band (Kairo)
TEAL = '#1F5A55'    # deep sea teal, also the ink of the waves
INK = '#1B2F2C'     # near-black teal for outlines and hull
SAIL = '#B4532E'    # terracotta sail
SUN = '#E2B950'     # ochre sun / moon
SAND = '#E8CF86'    # warm yellow water (Kairo)
SLATE = '#7F98A2'   # night sky (moon-and-plant print)
JADE = '#2E9B80'    # mask green


def spiral_wave(start, c1, c2, centre, r0, r1, turns, theta0, direction=1, n=140):
    """Points for a lead-in cubic Bezier that flows into a spiral (the curl of a wave).
    start, c1, c2: the Bezier's start and control points; it ends where the spiral starts.
    centre, r0 -> r1: the spiral shrinks from r0 to r1 over `turns` turns, starting at angle theta0
    (degrees, SVG orientation: 0 = right, 90 = down). direction 1 = clockwise on screen."""
    cx, cy = centre
    t0 = math.radians(theta0)
    p3 = (cx + r0 * math.cos(t0), cy + r0 * math.sin(t0))
    pts = []
    for i in range(n + 1):
        t = i / n
        x = (1 - t) ** 3 * start[0] + 3 * (1 - t) ** 2 * t * c1[0] + 3 * (1 - t) * t * t * c2[0] + t ** 3 * p3[0]
        y = (1 - t) ** 3 * start[1] + 3 * (1 - t) ** 2 * t * c1[1] + 3 * (1 - t) * t * t * c2[1] + t ** 3 * p3[1]
        pts.append((x, y))
    m = int(n * turns * 1.6)
    for i in range(1, m + 1):
        t = i / m
        r = r0 + (r1 - r0) * (t ** 0.85)
        a = t0 + direction * t * turns * 2 * math.pi
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def smooth(pts):
    return 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts)


def banded(d, widths, colours, cap='round'):
    """Stacked strokes along one centre-line: the woodblock wave band."""
    return ''.join(
        f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="{cap}" stroke-linejoin="round"/>'
        for w, c in zip(widths, colours))


FILTERS = f'''
<filter id="block" x="-5%" y="-5%" width="110%" height="110%">
  <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" result="n"/>
  <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/>
</filter>
<filter id="grain" x="0" y="0" width="100%" height="100%">
  <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="3" result="g"/>
  <feColorMatrix in="g" type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.28  0 0 0 0 0.18  0 0 0 0.42 -0.12"/>
</filter>
<filter id="mottle" x="0" y="0" width="100%" height="100%">
  <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="11" result="m"/>
  <feColorMatrix in="m" type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.36  0 0 0 0 0.22  0 0 0 0.2 -0.06"/>
</filter>
'''


def frame(body, bg=PAPER):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>{FILTERS}</defs>
<rect width="1024" height="1024" fill="{bg}"/>
<g filter="url(#block)">{body}</g>
<rect width="1024" height="1024" filter="url(#mottle)" style="mix-blend-mode:multiply"/>
<rect width="1024" height="1024" filter="url(#grain)" style="mix-blend-mode:multiply"/>
</svg>'''


def sail(x, y, s=1.0, colour=SAIL, thin_hull=False):
    """A lateen sail leaning into the wind, mast and small hull. (x, y) = foot of the mast."""
    def p(px, py):
        return f'{x + px * s:.1f} {y + py * s:.1f}'
    sail_d = f'M{p(-10, -340)} C{p(130, -250)} {p(250, -120)} {p(255, -22)} Q{p(100, -34)} {p(-40, -14)} C{p(-34, -120)} {p(-26, -240)} {p(-10, -340)} Z'
    hull_d = f'M{p(-160, -6)} C{p(-60, 14)} {p(160, 14)} {p(262, -12)} C{p(220, 58)} {p(-100, 66)} {p(-160, -6)} Z'
    if thin_hull:
        hull_d = f'M{p(-150, 0)} C{p(-60, 26)} {p(150, 26)} {p(250, -6)} C{p(200, 44)} {p(-90, 50)} {p(-150, 0)} Z'
    return (f'<path d="{sail_d}" fill="{colour}" stroke="{INK}" stroke-width="{7 * s:.1f}" stroke-linejoin="round"/>'
            f'<path d="M{p(-12, -336)} L{p(-40, 6)}" stroke="{INK}" stroke-width="{8 * s:.1f}" stroke-linecap="round"/>'
            f'<path d="{hull_d}" fill="{INK}"/>')


def wave_mass(pts, fill=TEAL, lead=141, curl=0.46, flow=(), flow_colour=PAPER):
    """Fill the body of a wave under its crest line: the lead-in, the first part of the curl, then down
    to the bottom edge. `flow` = vertical offsets of thin parallel lines drawn inside the body."""
    turn_pts = len(pts) - lead
    body = pts[:lead + int(turn_pts * curl / 1.15)]
    x_end, y_end = body[-1]
    back = [(x_end, y_end), (x_end + 10, y_end + 150), (x_end + 110, y_end + 190), (1124, y_end + 200)]
    poly = body + [tuple((1 - t) ** 3 * back[0][k] + 3 * (1 - t) ** 2 * t * back[1][k] + 3 * (1 - t) * t * t * back[2][k] + t ** 3 * back[3][k]
                         for k in (0, 1)) for t in (i / 30 for i in range(1, 31))]
    poly += [(1124, 1124), (-100, 1124), (-100, body[0][1])]
    out = f'<path d="{smooth(poly)} Z" fill="{fill}"/>'
    for dy in flow:
        line = [(x, y + dy) for x, y in pts[:lead - 20]]
        out += f'<path d="{smooth(line)}" fill="none" stroke="{flow_colour}" stroke-width="9" stroke-linecap="round"/>'
    return out


WAVE = ([70, 50, 32, 14], [TEAL, PAPER, TEAL, PAPER])


def concept_a():
    """Kairo: pink sky, ochre sun on the teal horizon, yellow sea, and a large sail riding the crest of
    the front wave, which curls up ahead of the bow. The hull rests on the crest's top band,
    tilted up the wave's face."""
    w1 = spiral_wave((-60, 800), (150, 730), (380, 735), (610, 760), 120, 26, 1.15, 200, 1)
    w2 = spiral_wave((380, 1060), (600, 960), (790, 790), (905, 860), 92, 20, 1.1, 210, 1)
    return frame(f'''
<rect y="0" width="1024" height="240" fill="{SKY}"/>
<rect y="240" width="1024" height="76" fill="{TEAL}"/>
<path d="M676 240 A100 100 0 0 1 876 240 Z" fill="{SUN}" stroke="{INK}" stroke-width="8"/>
<rect y="316" width="1024" height="708" fill="{SAND}"/>
<path d="M-20 362 C160 334 300 392 520 364 S880 334 1050 372" fill="none" stroke="{PAPER}" stroke-width="28"/>
<path d="M-20 362 C160 334 300 392 520 364 S880 334 1050 372" fill="none" stroke="{TEAL}" stroke-width="9" transform="translate(0 19)"/>
{wave_mass(w2, flow=(56,))}
{banded(smooth(w2), *WAVE)}
{wave_mass(w1, flow=(66, 128))}
{banded(smooth(w1), *WAVE)}
<g transform="rotate(-5 280 659)">{sail(280, 659, 1.15)}</g>
''')


def concept_b():
    """Sail and sun: three shapes only, so it holds at 60 px. Cream paper, big ochre sun, terracotta sail,
    one banded wave across the bottom ending in a spiral."""
    w = spiral_wave((-80, 900), (200, 1010), (520, 640), (700, 740), 150, 32, 1.2, 195, 1)
    return frame(f'''
<circle cx="690" cy="330" r="190" fill="{SUN}" stroke="{INK}" stroke-width="9"/>
{sail(380, 735, 1.32)}
{wave_mass(w, flow=(70, 130))}
{banded(smooth(w), [92, 66, 42, 18], [TEAL, PAPER, TEAL, PAPER])}
''')


def concept_c():
    """Day Two: the wave is drawn as a "2". Top hook and flat base, the base breaking into a curl;
    the sail rides the base. Deep teal ground, cream and teal banding."""
    # centre-line of a "2": the top hook is an arc over the top, then a sweep down-left to the base
    cx, cy, r = 500, 380, 200
    pts = [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in range(195, 381, 3)]
    x0, y0 = pts[-1]
    lead = [(x0, y0), (x0 - 40, y0 + 120), (360, 660), (250, 800)]
    for i in range(1, 60):
        t = i / 60
        pts.append(tuple((1 - t) ** 3 * lead[0][k] + 3 * (1 - t) ** 2 * t * lead[1][k] + 3 * (1 - t) * t * t * lead[2][k] + t ** 3 * lead[3][k] for k in (0, 1)))
    pts += spiral_wave((250, 800), (420, 812), (620, 812), (770, 712), 100, 22, 1.15, 90, -1)
    return frame(f'''
<rect y="0" width="1024" height="1024" fill="{TEAL}"/>
<circle cx="800" cy="215" r="92" fill="{SUN}"/>
{banded(smooth(pts), [104, 76, 50, 22], [PAPER, TEAL, PAPER, TEAL])}
''', bg=TEAL)


def concept_d():
    """Night crossing (moon-and-plant print): slate sky, a large paper moon, the sail crossing it in ink
    and terracotta, banded waves below."""
    w1 = spiral_wave((-60, 900), (160, 1000), (380, 700), (520, 780), 110, 24, 1.15, 200, 1)
    w2 = spiral_wave((400, 1100), (560, 960), (760, 740), (870, 820), 95, 20, 1.1, 210, 1)
    return frame(f'''
<rect width="1024" height="1024" fill="{SLATE}"/>
<circle cx="560" cy="430" r="330" fill="{PAPER}"/>
{sail(470, 760, 1.25)}
{banded(smooth(w2), [70, 50, 32, 14], [INK, SLATE, INK, SLATE])}
{banded(smooth(w1), [70, 50, 32, 14], [INK, PAPER, INK, PAPER])}
''', bg=SLATE)


def concept_a1():
    """Kairo, first draft: sail half behind the front wave, waves up to about the middle of the icon."""
    w1 = spiral_wave((-60, 860), (180, 980), (420, 600), (560, 700), 120, 26, 1.15, 200, 1)
    w2 = spiral_wave((380, 1100), (560, 940), (760, 680), (880, 780), 105, 22, 1.1, 210, 1)
    return frame(f'''
<rect x="-40" y="-40" width="1104" height="370" fill="{SKY}"/>
<rect x="-40" y="330" width="1104" height="92" fill="{TEAL}"/>
<path d="M600 330 A112 112 0 0 1 824 330 Z" fill="{SUN}" stroke="{INK}" stroke-width="8"/>
<rect x="-40" y="422" width="1104" height="642" fill="{SAND}"/>
<path d="M-20 470 C160 440 300 500 520 470 S880 440 1050 480" fill="none" stroke="{PAPER}" stroke-width="34"/>
<path d="M-20 470 C160 440 300 500 520 470 S880 440 1050 480" fill="none" stroke="{TEAL}" stroke-width="9" transform="translate(0 22)"/>
{sail(300, 660, 1.0, thin_hull=True)}
{wave_mass(w2, flow=(60,))}
{banded(smooth(w2), *WAVE)}
{wave_mass(w1, flow=(60, 115))}
{banded(smooth(w1), *WAVE)}
''')


def concept_a2():
    """Kairo, second draft (dt1): large sail riding clear above two lower curling waves."""
    w1 = spiral_wave((-60, 1010), (200, 1100), (420, 810), (600, 890), 104, 22, 1.15, 200, 1)
    w2 = spiral_wave((430, 1210), (610, 1090), (800, 870), (905, 940), 88, 19, 1.1, 210, 1)
    return frame(f'''
<rect y="0" width="1024" height="262" fill="{SKY}"/>
<rect y="262" width="1024" height="80" fill="{TEAL}"/>
<path d="M676 262 A104 104 0 0 1 884 262 Z" fill="{SUN}" stroke="{INK}" stroke-width="8"/>
<rect y="342" width="1024" height="682" fill="{SAND}"/>
<path d="M-20 392 C160 362 300 422 520 392 S880 362 1050 402" fill="none" stroke="{PAPER}" stroke-width="30"/>
<path d="M-20 392 C160 362 300 422 520 392 S880 362 1050 402" fill="none" stroke="{TEAL}" stroke-width="9" transform="translate(0 20)"/>
<path d="M120 748 C260 734 520 734 760 744" fill="none" stroke="{PAPER}" stroke-width="16" stroke-linecap="round"/>
<path d="M200 782 C330 772 500 772 640 778" fill="none" stroke="{TEAL}" stroke-width="9" stroke-linecap="round"/>
{sail(370, 700, 1.3)}
{wave_mass(w2, flow=(56,))}
{banded(smooth(w2), *WAVE)}
{wave_mass(w1, flow=(58, 112))}
{banded(smooth(w1), *WAVE)}
''')


CONCEPTS = {
    'A1': ('Kairo, first draft (chosen)', concept_a1),
    'A2': ('Kairo, second draft', concept_a2),
    'A': ('Kairo, on the crest', concept_a),
    'B': ('Sail and sun', concept_b),
    'C': ('The wave is a 2', concept_c),
    'D': ('Night crossing', concept_d),
}


def icon(concept):
    return CONCEPTS[concept][1]()
