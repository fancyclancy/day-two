#!/bin/bash
# Downloads the public-domain texts the Wisdom quotes are checked against into ./src (gitignored).
# Project Gutenberg through its PGLAF mirror (www.gutenberg.org refuses this machine's TLS), Seneca from Wikisource.
cd "$(dirname "$0")" && mkdir -p src && cd src
# 15877 Marcus Aurelius (Long) · 10661 Epictetus, Discourses + Encheiridion (Long) · 871 Golden Sayings (Crossley)
# 216 Tao Te Ching (Legge) · 2017 Dhammapada (Müller) · 2388 Bhagavad Gita (Arnold) · 2944 Emerson, Essays I · 29433 Nature
# 205 Walden · 52958 Julian of Norwich (Warrack) · 6519 Kabir (Tagore) · 7164 Gitanjali · 6524 Stray Birds
# 1653 Imitation of Christ (Benham) · 18269 Pascal (Trotter) · 14328 Boethius (James) · 8547 Pirke Avot (Gorfinkle)
# 3330 Analects (Legge) · 3283 Upanishads (Paramananda)
for id in 15877 10661 871 216 2017 2388 2944 29433 205 52958 6519 7164 6524 1653 18269 14328 8547 3330 3283; do
  [ -s pg$id.txt ] || curl -sfL -o pg$id.txt https://gutenberg.pglaf.org/cache/epub/$id/pg$id.txt || echo "failed: $id"
done
if [ ! -s seneca.txt ]; then
  for n in 1 2 6 7 13 16 41; do
    echo "LETTER $n"
    curl -sfL "https://en.wikisource.org/w/index.php?title=Moral_letters_to_Lucilius/Letter_$n&action=render" | python3 -I -c 'import sys,re,html; t=sys.stdin.read(); t=re.sub(r"<style.*?</style>","",t,flags=re.S); t=re.sub(r"<sup.*?</sup>","",t,flags=re.S); t=re.sub(r"<(p|br|div|h\d)[^>]*>","\n",t); t=re.sub(r"<[^>]+>","",t); print(html.unescape(t))'
  done > seneca.txt
fi
