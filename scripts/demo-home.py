"""Fabrique un faux dossier personnel pour les tests d'interface : demo-home.py <dossier>"""
import os, sys, random, shutil
from PIL import Image, ImageDraw, ImageFilter
root = sys.argv[1]; random.seed(4)
def p(rel):
    f = os.path.join(root, rel); os.makedirs(os.path.dirname(f), exist_ok=True); return f
def blob(rel, mb, age=30):
    f = p(rel)
    with open(f, 'wb') as h: h.write(os.urandom(int(mb * 1e6)))
    t = 1766400000 - age * 86400; os.utime(f, (t, t)); return f
def photo(rel, a, b, seed):
    im = Image.new('RGB', (1200, 800)); d = ImageDraw.Draw(im); r = random.Random(seed)
    for y in range(800): d.line([(0, y), (1200, y)], fill=tuple(int(a[i] + (b[i] - a[i]) * y / 800) for i in range(3)))
    d.ellipse((760, 150, 900, 290), fill=(255, 240, 205))
    for k in range(4):
        c = tuple(int(v * (.75 - k * .16)) for v in b); y = 430 + k * 90
        d.polygon([(0, 800)] + [(x, y + r.randint(-70, 50)) for x in range(0, 1300, 130)] + [(1200, 800)], fill=c)
    im = Image.blend(im.filter(ImageFilter.GaussianBlur(1.2)), Image.effect_noise((1200, 800), 40).convert('RGB'), .05)
    im.save(p(rel), 'PNG'); return p(rel)
def dup(f, *rels):
    for i, r in enumerate(rels): shutil.copyfile(f, p(r)); t = 1766400000 - (i * 40 + 5) * 86400; os.utime(p(r), (t, t))
D, I, V, T = 'Documents/', 'Pictures/', 'Videos/', 'Downloads/'
names = ['Lac au lever du jour', 'Crête sud', 'Col en octobre', 'Refuge', 'Vallée']
cols = [((240,150,110),(60,80,130)), ((120,170,220),(40,70,90)), ((250,200,130),(110,60,50)), ((150,190,200),(50,90,80)), ((220,170,200),(70,60,120))]
for i, (n, c) in enumerate(zip(names, cols)):
    f = photo(f'{I}Vacances 2025/{n}.png', *c, i); dup(f, f'{T}{n} (1).png', *( [f'{D}Partage/{n}.png'] if i % 2 == 0 else []))
f = blob(V+'Montage mariage.mov', 210, 200); dup(f, 'Desktop/À trier/Montage mariage.mov')
f = blob(V+'Rando drone.mp4', 120, 90); dup(f, T+'Rando drone.mp4', 'Desktop/Rando drone copie.mp4')
f = blob(D+'Factures/Archive 2024.zip', 46, 300); dup(f, T+'Archive 2024.zip')
f = blob(D+'Présentation client.pdf', 18); dup(f, D+'Présentation client v2.pdf')
f = blob('Music/Sessions/Prise 3.wav', 64); dup(f, 'Desktop/Prise 3.wav')
blob(V+'Interview.mp4', 160); blob(D+'Base photos.zip', 85, 400); blob('Music/Album.flac', 70); blob(T+'Blender.dmg', 75, 220); blob(T+'Vieux projet.zip', 38, 500)
for i in range(30): blob(f'{D}Notes/note {i}.pdf', random.uniform(.3, 3))
for n, mb in [('com.spotify.client', 64), ('com.google.Chrome', 41), ('com.tinyspeck.slackmacgap', 22), ('Homebrew', 35), ('pip', 9), ('com.apple.Safari', 8)]: blob(f'Library/Caches/{n}/data', mb)
blob('Library/Logs/DiagnosticReports/r.log', 3); blob('Library/Developer/Xcode/DerivedData/App-abc/x', 58)
