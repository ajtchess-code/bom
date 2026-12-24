"""Collect the game's own names for ships, ports, ammunition and so on.

Usage: python3 build_glossary.py /path/to/wosbwiki
Reads assets/i18n-glossary.json (terms from the game's language files) and
search.json (what each page is about) and writes glossary.json next to this file.
"""
import json,re,sys
from pathlib import Path
wiki=Path(sys.argv[1]);here=Path(__file__).parent
terms=json.loads((wiki/'assets/i18n-glossary.json').read_text())
pages=json.loads((wiki/'search.json').read_text())
langs=['ko','ru','es','zh']
wanted={'Ships','Ports','Cannons','Ammunition','Ship Upgrades','Resources','Crew'}
# Everyday English words. The translation models already handle them, and a sentence
# such as "what a surprise" must not become the name of a ship.
common=set('''adventure victory surprise phoenix friday saturday animals beam bronze coal copper food gold iron rum sails silver
sugar tobacco water wood wool tools medicine provisions salt spices tea coffee cotton paper glass leather meat fish fruit
grain bread clothes weapons gunpowder cannon mortar carronade captain sailor sailors soldier soldiers gunner cook doctor
carpenter pirate pirates empire courage luck speed armor repair service crown standard large small light heavy medium
fire smoke bomb bombs balls ball grape grapeshot chain chains bar shot pearl diamond emerald mystery essence escudo
resolve endurance discovery enterprise neptune mercury triton hermes balloon union liberty freedom constitution
hero lion tiger eagle falcon swan dolphin whale shark dragon poison escort raid prize ghost wind storm'''.split())
rows={}
def add(en,values):
    key=en.casefold()
    if key in rows or len(en)<4 or not all(values):return
    rows[key]=[en,*values]
def term(en):return [terms[l].get(en,'') for l in langs]
for page in pages:
    en=page['t'].strip();kind=page.get('c','')
    if kind not in wanted or en.casefold() in common or len(en)>34 or re.search(r'[()/:]',en):continue
    # Single words outside ships and ports are ordinary words in every sense that matters.
    if ' ' not in en and kind not in ('Ships','Ports'):continue
    values=term(en)
    # Proper names with no entry are written the same way in every language.
    if not all(values):
        if kind not in ('Ships','Ports'):continue
        values=[v or en for v in values]
    if all(v==en for v in values) and ' ' not in en and len(en)<5:continue
    add(en,values)
    if kind=='Ports':
        # Players say "Aruba", not "Port Aruba".
        bare=re.sub(r'^Port |^Puerto | Bay$','',en)
        if bare!=en and bare.casefold() not in common:
            found=term(bare)
            add(bare,[f or re.sub(r'^Port |^Порт | Bay$','',v) for f,v in zip(found,values)])
# Calls used in battle, which the wiki has no page for.
for line in '''broadside|현측 일제사격|бортовой залп|andanada|舷侧齐射
chain shot|쇠사슬탄|цепные ядра|balas encadenadas|链弹
port battle|항구전|бой за порт|batalla portuaria|港口战
fire ship|화공선|брандер|brulote|火船
hard to port|좌현 최대타|лево на борт|todo a babor|左满舵
hard to starboard|우현 최대타|право на борт|todo a estribor|右满舵
port side|좌현|левый борт|babor|左舷
starboard side|우현|правый борт|estribor|右舷
line of battle|전열|линия баталии|línea de batalla|战列线
hold the line|전열 유지|держать строй|mantengan la línea|保持战线
focus fire|집중 사격|фокусируйте огонь|concentren el fuego|集火'''.splitlines():
    en,*values=line.split('|');rows.pop(en.casefold(),None);add(en,values)
out=sorted(rows.values(),key=lambda r:(-len(r[0]),r[0]))
(here/'glossary.json').write_text('[\n'+',\n'.join(json.dumps(r,ensure_ascii=False) for r in out)+'\n]\n')
print(len(out),'terms')
