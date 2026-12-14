import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from refresh import read

for host, source in [('data.cityofnewyork.us','qgea-i56i'), ('data.ny.gov','5wq4-mkjj'), ('data.ny.gov','wujg-7c2s')]:
    try:
        m = read(f'https://{host}/api/views/{source}.json')
        print('::notice::',source,m['name'],[(r['fieldName'],r['dataTypeName']) for r in m['columns']][:18])
    except Exception as e:
        print('::notice::',source,type(e).__name__)
