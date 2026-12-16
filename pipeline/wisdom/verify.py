import re, sys
sys.path.insert(0, '.')
from quotes import Q
from find import find
def clean(s):
    s = re.sub(r'\[\d+\]|\[[A-Z]\]|\s*\(\d+\)\.?', '', s)
    return s
bad = 0
import find as F
orig = F.norm
F.norm = lambda s: orig(clean(s))
for (qid, text, by, work, where, tr, src) in Q:
    # the Gutenberg scan of Warrack has two OCR slips here ('shall', 'shah' for 'shalt'); the printed book reads 'shalt'
    t2 = text.replace('thou shalt not be travailed, thou shalt not be afflicted', 'thou shall not be travailed, thou shah not be afflicted')
    r = find(src, t2)
    if not r: print('FAIL', qid, text[:70]); bad += 1
    elif '-v' in sys.argv: print('ok  ', qid, where, '||', ' | '.join(r[0]))
print(len(Q), 'quotes,', bad, 'failed')
