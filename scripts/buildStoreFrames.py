# Builds the captioned App Store screenshots and the product-page header from
# the app's real screen captures. Usage: python -I frames.py <repo> <out_dir>
import os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO, OUT = sys.argv[1], sys.argv[2]
FONTS = os.path.join(REPO, 'node_modules', '@expo-google-fonts')
SERIF = os.path.join(FONTS, 'playfair-display', '400Regular', 'PlayfairDisplay_400Regular.ttf')
SERIF_IT = os.path.join(FONTS, 'playfair-display', '400Regular_Italic', 'PlayfairDisplay_400Regular_Italic.ttf')
SANS = os.path.join(FONTS, 'instrument-sans', '600SemiBold', 'InstrumentSans_600SemiBold.ttf')
SANS_R = os.path.join(FONTS, 'instrument-sans', '400Regular', 'InstrumentSans_400Regular.ttf')
LOGO = os.path.join(REPO, 'assets', 'brand', 'logo-final.png')

PAPER, BONE, INK, TOBACCO, CAMEL, HAIR = '#F7F3ED', '#FDFBFA', '#1C1C1C', '#7A5C43', '#B89664', '#E4DDD3'


def spaced(draw, xy, text, font, fill, tracking):
    """Text with letter-spacing; returns its width."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking
    return x - xy[0] - tracking


def spaced_width(draw, text, font, tracking):
    return sum(draw.textlength(ch, font=font) + tracking for ch in text) - tracking


def wrap(draw, text, font, max_width):
    lines, line = [], ''
    for word in text.split():
        trial = (line + ' ' + word).strip()
        if draw.textlength(trial, font=font) <= max_width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    return lines + [line]


def logo(width):
    im = Image.open(LOGO).convert('RGBA')
    # The file's ground is white: make it transparent so it sits on the paper.
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if r > 244 and g > 244 and b > 244:
                px[x, y] = (r, g, b, 0)
    return im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)


def card(canvas, shot, left, top, width, radius):
    """The app screen as a rounded card with a soft shadow, running off the bottom."""
    shot = shot.convert('RGB').resize((width, round(shot.height * width / shot.width)), Image.LANCZOS)
    height = min(shot.height, canvas.height - top + radius)
    shot = shot.crop((0, 0, width, height))
    mask = Image.new('L', (width, height), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, width - 1, height + radius), radius=radius, fill=255)
    shadow = Image.new('RGBA', canvas.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (left, top + round(width * 0.02), left + width, top + height + radius), radius=radius, fill=(60, 40, 25, 70)
    )
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(round(width * 0.035))))
    canvas.paste(shot, (left, top), mask)
    ImageDraw.Draw(canvas).rounded_rectangle(
        (left, top, left + width - 1, top + height + radius), radius=radius, outline=HAIR, width=max(2, width // 500)
    )


def frame(size, shot_path, eyebrow, headline, brand=False, italic_tail=None):
    W, H = size
    u = W / 1206.0  # everything is drawn relative to the iPhone canvas width
    canvas = Image.new('RGBA', size, PAPER)
    draw = ImageDraw.Draw(canvas)
    y = round(150 * u)
    if brand:
        mark = logo(round(430 * u))
        canvas.alpha_composite(mark, ((W - mark.width) // 2, y))
        y += mark.height + round(70 * u)
    else:
        small = ImageFont.truetype(SANS, round(30 * u))
        width = spaced_width(draw, eyebrow, small, 7 * u)
        spaced(draw, ((W - width) / 2, y), eyebrow, small, TOBACCO, 7 * u)
        y += round(74 * u)
    big = ImageFont.truetype(SERIF, round((70 if brand else 84) * u))
    big_it = ImageFont.truetype(SERIF_IT, round((70 if brand else 84) * u))
    lines = [line for part in headline.split('|') for line in wrap(draw, part, big, W - round(170 * u))]
    for i, line in enumerate(lines):
        last = i == len(lines) - 1
        tail = italic_tail if last and italic_tail and line.endswith(italic_tail) else None
        head = line[: -len(tail)] if tail else line
        total = draw.textlength(head, font=big) + (draw.textlength(tail, font=big_it) if tail else 0)
        x = (W - total) / 2
        draw.text((x, y), head, font=big, fill=INK)
        if tail:
            draw.text((x + draw.textlength(head, font=big), y), tail, font=big_it, fill=CAMEL)
        y += round((88 if brand else 104) * u)
    top = y + round(64 * u)
    width = round(W * (0.74 if W > 1500 else 0.80))
    card(canvas, Image.open(shot_path), (W - width) // 2, top, width, round(width * 0.062))
    return canvas.convert('RGB')


def header(size):
    """The product-page header: the logo on the brand's paper, one line under it."""
    W, H = size
    canvas = Image.new('RGBA', size, PAPER)
    draw = ImageDraw.Draw(canvas)
    mark = logo(round(H * 0.56))
    line = ImageFont.truetype(SERIF_IT, round(H * 0.066))
    text = "Wear what's moving - as you."
    text = text.replace(' - ', ' — ')
    gap = round(H * 0.07)
    block = mark.height + gap + round(H * 0.08)
    top = (H - block) // 2
    canvas.alpha_composite(mark, ((W - mark.width) // 2, top))
    draw.text(((W - draw.textlength(text, font=line)) / 2, top + mark.height + gap), text, font=line, fill=TOBACCO)
    return canvas.convert('RGB')


PHONE = os.path.join(REPO, 'store-assets', 'app-store-screenshots-6.7in')
PAD = os.path.join(REPO, 'store-assets', 'app-store-screenshots-ipad')
PLAN = [
    # (output name, iPhone capture, iPad capture, eyebrow, headline, brand?, italic tail)
    ('1-ai-outfit-stylist', '2-starter-look.png', '2-starter-look.png', '', 'Your AI outfit stylist', True, None),
    ('2-fashion-trends', '3-trends.png', None, 'THE TREND REPORT', 'Fashion trends, ranked for your city', False, None),
    ('3-shop-the-trend', '4-trend-pieces.png', '3-trend-pieces.png', 'SHOP THE TREND', 'Every trend, in pieces you can shop', False, None),
    ('4-matched-to-your-style', '5-shop.png', '4-shop.png', 'SHOP', 'Real products, matched to your style', False, None),
    ('5-your-price-mix', '6-price-mix.png', '5-price-mix.png', 'YOUR BUDGET', 'Prices arranged the way you shop', False, None),
    ('6-free', '1-welcome.png', '1-welcome.png', 'FREE · EVERY FEATURE', "Wear what's moving —|as you.", False, 'as you.'),
]

for device, folder, size in (('iphone', PHONE, (1206, 2622)), ('ipad', PAD, (2064, 2752))):
    out = os.path.join(OUT, 'screenshots-' + device)
    os.makedirs(out, exist_ok=True)
    for n, (name, phone_shot, pad_shot, eyebrow, headline, brand, tail) in enumerate(PLAN):
        shot = phone_shot if device == 'iphone' else pad_shot
        if not shot:
            continue
        image = frame(size, os.path.join(folder, shot), eyebrow, headline, brand, tail)
        path = os.path.join(out, name + '.png')
        image.save(path, optimize=True)
        print(device, os.path.basename(path), image.size, round(os.path.getsize(path) / 1024), 'KB')

os.makedirs(os.path.join(OUT, 'header'), exist_ok=True)
for size in ((3840, 1646), (5244, 2950)):
    image = header(size)
    path = os.path.join(OUT, 'header', 'header-%dx%d.png' % size)
    image.save(path, optimize=True)
    print('header', os.path.basename(path), image.size, round(os.path.getsize(path) / 1024), 'KB')
