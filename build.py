#!/usr/bin/env python3
"""Build index.html = src/template.html with core.js inlined at /*CORE*/."""
import pathlib, re, sys
root = pathlib.Path(__file__).parent
t = (root / 'src' / 'template.html').read_text()
t = t.replace('/*CORE*/', (root / 'core.js').read_text())
r3 = root / 'dist' / 'r3d.js'
t = t.replace('/*R3D*/', r3.read_text() if r3.exists() else 'var R3D=undefined;')
(root / 'index.html').write_text(t)
print('built index.html', len(t), 'bytes')
if '--check' in sys.argv:
    import subprocess, tempfile
    js = re.findall(r'<script>(.*?)</script>', t, re.S)[-1]
    with tempfile.NamedTemporaryFile('w', suffix='.js', delete=False) as f:
        f.write(js)
    sys.exit(subprocess.call(['node', '--check', f.name]))
