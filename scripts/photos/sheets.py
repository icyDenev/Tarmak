# Temporary: open street photos of Varna (Mapillary contributors, CC BY-SA 4.0) as contact sheets, to study what stands where.
import io, json, os, pathlib, urllib.parse, urllib.request, concurrent.futures as cf, time
from PIL import Image, ImageDraw, ImageFont
T = os.environ['MAPILLARY_TOKEN']; W, H, C, R = 480, 360, 4, 4
rows = json.load(open('scripts/photos/pick.json')); font = ImageFont.load_default(size=17)
def get(url, auth=False):
    for i in range(4):
        try:
            q = urllib.request.Request(url, headers={'Authorization': 'OAuth ' + T} if auth else {})
            return urllib.request.urlopen(q, timeout=60).read()
        except Exception as e:
            err = type(e).__name__ + ' ' + str(getattr(e, 'code', '')); time.sleep(1.5 * (i + 1))
    print('failed', err); return None
def load(row):
    a, i, id, x, z, c, d, pano = row
    meta = get(f'https://graph.mapillary.com/{urllib.parse.quote(str(id))}?fields=thumb_1024_url', True)
    raw = meta and json.loads(meta).get('thumb_1024_url'); raw = raw and get(raw)
    if not raw: return row, None
    im = Image.open(io.BytesIO(raw)).convert('RGB'); im.thumbnail((W, H))
    t = Image.new('RGB', (W, H)); t.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
    g = ImageDraw.Draw(t); s = f'{i}  {x},{z}  {c}\u00b0  {d[:7]}'; g.rectangle((0, 0, g.textlength(s, font) + 8, 22), fill='black'); g.text((4, 1), s, 'yellow', font)
    return row, t
out = pathlib.Path('scripts/photos/out'); out.mkdir(parents=True, exist_ok=True); lost = 0
with cf.ThreadPoolExecutor(12) as ex:
    for a in dict.fromkeys(r[0] for r in rows):
        rs = [r for r in rows if r[0] == a]
        for k in range(0, len(rs), C * R):
            sheet = Image.new('RGB', (W * C, H * R)); n = 0
            for j, (row, t) in enumerate(ex.map(load, rs[k:k + C * R])):
                if t: sheet.paste(t, (j % C * W, j // C * H)); n += 1
                else: lost += 1
            if n: sheet.save(out / f'{a}-{k // (C * R):03}.jpg', quality=72, optimize=True)
        print(a, len(rs), flush=True)
print('photos', len(rows), 'lost', lost)
raise SystemExit(lost > len(rows) / 2)
