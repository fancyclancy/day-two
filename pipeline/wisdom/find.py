import sys, re, os
def norm(s):
    s = s.replace('\u200b','').replace('_','').replace('’',"'").replace('‘',"'").replace('“','"').replace('”','"').replace('--','—').replace('—',' — ')
    return re.sub(r'\s+', ' ', s).strip().lower()
def load(src):
    lines = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'src', src), encoding='utf-8-sig').read().replace('\r','').split('\n')
    nj = ''; starts = []
    for l in lines:
        starts.append(len(nj)); t = norm(l)
        if t: nj += t + ' '
    return lines, nj, starts
HEAD = re.compile(r'^(BOOK|Book|CHAPTER|Chapter|LETTER|Letter|DISCOURSE|SECTION|Chap|PART|Part|SONG|Song|\[?Chapter)\b|^[IVXLC]+\.?$|^\d+\.?$|^\d+\.\s|^[IVXLC]+\.\s')
def find(src, phrase, ctx=True):
    lines, nj, starts = load(src)
    q = re.sub(r'[.;,!:]+$', '', norm(phrase)); idx = nj.find(q)
    if idx < 0: return None
    li = max(i for i,s in enumerate(starts) if s <= idx)
    heads = []
    for j in range(li, -1, -1):
        s = lines[j].strip()
        if HEAD.match(s):
            heads.append(s[:50])
            if len(heads) >= 3: break
    return heads, ' '.join(l.strip() for l in lines[li:li+4])[:300]
if __name__ == '__main__':
    r = find(sys.argv[1], sys.argv[2])
    if not r: print('NOT FOUND'); sys.exit(1)
    print(' | '.join(r[0])); print('   ', r[1])
