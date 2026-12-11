"""Render the chosen Day Two icon (concept A1, "Kairo" first draft) into app/icons/, plus a launch-screen preview.

File names carry a version prefix ("dt1") because iOS caches icons by URL: change it whenever the icon changes.
    python3 -I render_icon.py
"""
import os, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from icon_svg import icon
from PIL import Image, ImageDraw, ImageFilter

CHOSEN, PREFIX = 'A1', 'dt3'
OUT = os.path.join(HERE, '..', 'app', 'icons')
DESIGN = os.path.join(HERE, '..', 'design', 'icon')
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
PAPER = (0xF2, 0xEA, 0xDB)   # the app's paper (launch-screen background)
os.makedirs(OUT, exist_ok=True)

tmp = tempfile.mkdtemp()
svg, png = os.path.join(tmp, 'icon.svg'), os.path.join(tmp, 'icon.png')
open(svg, 'w').write(icon(CHOSEN))
subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1024,1024',
                f'--screenshot={png}', 'file://' + svg], check=True, capture_output=True)
art = Image.open(png).convert('RGB')
assert art.size == (1024, 1024), art.size
art.save(os.path.join(DESIGN, 'day-two-icon-1024.png'))

def rounded(size):
    im = art.resize((size, size), Image.LANCZOS).convert('RGBA')
    m = Image.new('L', (size * 4,) * 2, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=int(size * 4 * .225), fill=255)
    im.putalpha(m.resize((size, size), Image.LANCZOS))
    return im

def save(size, name, round_it=False):
    im = rounded(size) if round_it else art.resize((size, size), Image.LANCZOS)
    im.save(os.path.join(OUT, f'{PREFIX}-{name}.png'), optimize=True)
    print('wrote', f'{PREFIX}-{name}.png')

save(180, '180')            # apple-touch-icon: iOS rounds the corners itself
save(512, '512')            # manifest, also maskable (full bleed)
save(192, '192', True)      # manifest + favicon
save(384, 'logo', True)     # launch screen (112pt at 3x)

# launch-screen preview at iPhone 16 Pro size (402 x 874 pt, 3x): paper, icon centred with a soft shadow
W, H, S = 402 * 3, 874 * 3, 112 * 3
screen = Image.new('RGBA', (W, H), PAPER + (255,))
logo = rounded(S)
shadow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
sh = Image.new('RGBA', (S, S), (40, 30, 20, 0)); sh.putalpha(logo.getchannel('A').point(lambda a: int(a * .2)))
shadow.paste(sh, ((W - S) // 2, (H - S) // 2 + 30), sh)
screen = Image.alpha_composite(screen, shadow.filter(ImageFilter.GaussianBlur(60)))
screen.paste(logo, ((W - S) // 2, (H - S) // 2), logo)
screen.convert('RGB').resize((W // 3, H // 3), Image.LANCZOS).save(os.path.join(DESIGN, 'launch-preview.png'))
print('wrote launch-preview.png')
