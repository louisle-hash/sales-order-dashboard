"""Turns raw.json from i18n-harvest.cjs into web/scripts/i18n-harvest.json: VI->EN pairs, numbers and shared names replaced by placeholders."""
import json,re,os
p=json.load(open('/tmp/hv/pairs.json'))
NUM=re.compile(r'[$+\-−]?\d[\d,.]*[%KMB]?')
def cp(a,b):
    i=0
    while i<min(len(a),len(b)) and a[i]==b[i]: i+=1
    return i
exact={};pats={};skip=[]
for vi,ens in p.items():
    if len(ens)>1: continue
    en=ens[0]
    # shared prefix / suffix (data such as names) -> placeholder
    pre=cp(vi,en); suf=cp(vi[::-1],en[::-1])
    P=vi[:pre]; S=vi[len(vi)-suf:] if suf else ''
    # cut at word boundary
    if pre and pre<len(vi): P=P[:P.rfind(' ')+1] if ' ' in P else ''
    if suf and suf<len(vi): S=S[S.find(' '):] if ' ' in S else ''
    hasdata=lambda s: bool(re.search(r'[A-Z0-9$]',s))
    if not hasdata(P): P=''
    if not hasdata(S): S=''
    core_vi=vi[len(P):len(vi)-len(S)]; core_en=en[len(P):len(en)-len(S)]
    a=NUM.findall(core_vi); b=NUM.findall(core_en)
    if not P and not S and not a: exact[vi]=en; continue
    if sorted(set(a))!=sorted(set(b)) or len(a)!=len(b):
        if not P and not S: exact[vi]=en; continue
        a=[]
    parts=NUM.split(core_vi) if a else [core_vi]
    DATA='([^À-ỹ]+?)';NUMG='([$+\\-−]?\\d[\\d,.]*[%KMB]?)'
    rx=(DATA if P else '')
    for i,part in enumerate(parts):
        rx+=re.escape(part)
        if i<len(a): rx+=NUMG
    if S: rx+=DATA
    rx='^'+rx+'$'
    out=core_en; k=1 if P else 0
    order=[a.index(t) for t in NUM.findall(core_en)] if a else []
    # replace en tokens in order with $n
    toks=iter(order); out=NUM.sub(lambda m:'$'+str(next(toks)+1+(1 if P else 0)),core_en) if a else core_en
    out=('$1' if P else '')+out+('$'+str(len(a)+1+(1 if P else 0)) if S else '')
    pats.setdefault(rx,out)
print(len(exact),len(pats))
json.dump({'exact':exact,'patterns':[[k,v] for k,v in pats.items()]},open('web/scripts/i18n-harvest.json','w'),ensure_ascii=False,indent=0)
