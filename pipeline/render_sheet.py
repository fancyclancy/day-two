"""Render every icon concept and a review sheet (full size, home-screen size, on a wallpaper).
    python3 -I render_sheet.py [A B ...]   -> design/icon/<concept>.png and design/icon/sheet.png"""
import os, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from icon_svg import icon, CONCEPTS
from PIL import Image, ImageDraw, ImageFont

CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
OUT = os.path.join(HERE, '..', 'design', 'icon')
os.makedirs(OUT, exist_ok=True)

def render(key):
    tmp = tempfile.mkdtemp()
    svg, png = os.path.join(tmp, 'i.svg'), os.path.join(OUT, f'{key}.png')
    open(svg, 'w').write(icon(key))
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1024,1024',
                    f'--screenshot={png}', 'file://' + svg], check=True, capture_output=True)
    return Image.open(png).convert('RGB')

def rounded(im, size):
    im = im.resize((size, size), Image.LANCZOS).convert('RGBA')
    m = Image.new('L', (size * 4,) * 2, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=int(size * 4 * .225), fill=255)
    im.putalpha(m.resize((size, size), Image.LANCZOS))
    return im

keys = sys.argv[1:] or list(CONCEPTS)
arts = {k: render(k) for k in keys}
W, H = 560 + 40, 760
sheet = Image.new('RGB', (W * len(keys), H), (236, 233, 226))
try:
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 26)
except OSError:
    font = ImageFont.load_default()
d = ImageDraw.Draw(sheet)
for i, k in enumerate(keys):
    x = i * W + 20
    sheet.paste(rounded(arts[k], 520), (x + 20, 20), rounded(arts[k], 520))
    d.text((x + 20, 556), f'{k}  {CONCEPTS[k][0]}', fill=(30, 30, 30), font=font)
    # home screen: 60pt icon at 3x = 180px, then actual 60px, on light and dark wallpaper
    for j, (bg, size) in enumerate([((60, 70, 90), 180), ((60, 70, 90), 60), ((225, 220, 212), 60)]):
        bx = x + 20 + [0, 230, 380][j]
        d.rectangle((bx, 600, bx + (200 if size == 180 else 130), 750), fill=bg)
        ic = rounded(arts[k], size)
        sheet.paste(ic, (bx + (10 if size == 180 else 35), 610 if size == 180 else 640), ic)
sheet.save(os.path.join(OUT, 'sheet.png'))
print('ok', keys)
