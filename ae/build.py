"""Build a local CEP folder using the same inlined engine as the web studio."""
from pathlib import Path
import sys
import shutil
import json

here = Path(__file__).resolve().parent
root = here.parent
sys.path.insert(0, str(root))
from studio.build import render_html


def build():
    out = root / '.cache' / 'E-Studio-CEP'
    (out / 'CSXS').mkdir(parents=True, exist_ok=True)
    shutil.copyfile(here / 'manifest.xml', out / 'CSXS' / 'manifest.xml')
    host = (here / 'bridge.jsx').read_text()
    for name in ('audio', 'markers'):
        host = host.replace('// @' + name.upper() + '@', (here / (name + '.jsx')).read_text())
    (out / 'host.jsx').write_text(host)
    html = render_html(root / 'studio', None)
    html = html.replace('</style>', (here / 'panel.css').read_text() + '</style>')
    html = html.replace('</header>', '</header>' + (here / 'panel.html').read_text())
    bridge = ((here / 'cache.js').read_text() + (here / 'stems.js').read_text() + (here / 'panel.js').read_text()).replace('"@PROJECT_ROOT@"', json.dumps(str(root)))
    html = html.replace('</html>', '<script>' + (here / 'pcm.js').read_text() + bridge + '</script></html>')
    html = html.replace('时间按原曲显示', '时间相对工作区起点').replace('02　识别与标注', '识别与标注')
    (out / 'index.html').write_text(html)
    print(out)


if __name__ == '__main__':
    build()
