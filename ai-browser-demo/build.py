#!/usr/bin/env python3
"""Собирает dist/index.html — один файл, который можно открыть где угодно."""
import pathlib
d = pathlib.Path(__file__).parent
html = (d / 'index.html').read_text(encoding='utf-8')
css = (d / 'styles.css').read_text(encoding='utf-8')
js = (d / 'app.js').read_text(encoding='utf-8')

html = html.replace('<link rel="stylesheet" href="/styles.css">', '<style>\n' + css + '\n</style>')
html = html.replace('<script src="/app.js"></script>', '<script>\n' + js + '\n</script>')
# single-file сборка живёт без SW и манифеста: никаких устаревших кэшей
html = html.replace('<link rel="manifest" href="/manifest.webmanifest">', '')
html = html.replace("if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});", '')
assert 'styles.css' not in html and 'src="/app.js"' not in html and 'serviceWorker' not in html, 'что-то не инлайнится'

out = d / 'dist' / 'index.html'
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding='utf-8')
print('dist/index.html:', len(html), 'байт')
