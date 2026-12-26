"""Puts the finished installer into the dashboard, and writes release.json for the GitHub release.
Run after build.py. The words that players see in the update window are in notes.json."""
import hashlib,json,re,shutil
from pathlib import Path
here=Path(__file__).parent
version=re.search(r'#define VERSION L"([\d.]+)"',(here/'app.c').read_text())[1]
notes=json.loads((here/'notes.json').read_text('utf8'))
assert list(notes)==['en','ko','es','ru','zh','fr','de'] and all(len(n)<=240 and '\n' not in n for n in notes.values())
data=(here/'build/MisfitSetup.exe').read_bytes()
release={'version':version,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'notes':notes}
(here/'build/release.json').write_text(json.dumps(release,ensure_ascii=False),'utf8')
site=here/'../../../apps/dashboard'
shutil.copy(here/'build/MisfitSetup.exe',site/'downloads/MisfitSetup.exe')
lines=''.join(f'    {k}: {json.dumps(v,ensure_ascii=False)},\n' for k,v in notes.items())
(site/'lib/misfitRelease.ts').write_text(f'''// Written by tools/misfit/windows/release.py. This copy is used until GitHub has a newer release.
export const misfitRelease = {{
  file: "MisfitSetup.exe",
  version: "{version}",
  bytes: {len(data)},
  sha256: "{release['sha256']}",
  // Shown in the desktop update window. Keep each one to about 200 characters.
  notes: {{
{lines}  }},
}} as const;
''','utf8')
print(version,len(data),release['sha256'])
