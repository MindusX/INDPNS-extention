#!/usr/bin/env python3
"""Crée le VSIX sans dépendance. Pour publier sur le Marketplace, utilisez de préférence « vsce package »."""
import json, zipfile
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

root = Path(__file__).resolve().parent.parent
pkg = json.loads((root / 'package.json').read_text(encoding='utf-8'))
files = {'package.json': 'package.json', 'README.md': 'readme.md', 'CHANGELOG.md': 'changelog.md', 'LICENSE': 'LICENSE.txt'}
files.update({p.relative_to(root).as_posix(): p.relative_to(root).as_posix() for d in ('out', 'media') for p in sorted((root / d).rglob('*')) if p.is_file()})

prop = lambda k, v: f'<Property Id={quoteattr(k)} Value={quoteattr(v)} />'
asset = lambda t, p: f'<Asset Type="{t}" Path="extension/{p}" Addressable="true" />'
manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id={quoteattr(pkg['name'])} Version={quoteattr(pkg['version'])} Publisher={quoteattr(pkg['publisher'])} />
<DisplayName>{escape(pkg['displayName'])}</DisplayName>
<Description xml:space="preserve">{escape(pkg['description'])}</Description>
<Tags>{escape(','.join(pkg['keywords']))}</Tags>
<Categories>{escape(','.join(pkg['categories']))}</Categories>
<GalleryFlags>Public</GalleryFlags>
<Properties>{prop('Microsoft.VisualStudio.Code.Engine', pkg['engines']['vscode'])}{prop('Microsoft.VisualStudio.Code.ExtensionKind', 'workspace')}</Properties>
<License>extension/LICENSE.txt</License>
<Icon>extension/{pkg['icon']}</Icon>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets>
{asset('Microsoft.VisualStudio.Code.Manifest', 'package.json')}
{asset('Microsoft.VisualStudio.Services.Content.Details', 'readme.md')}
{asset('Microsoft.VisualStudio.Services.Content.Changelog', 'changelog.md')}
{asset('Microsoft.VisualStudio.Services.Content.License', 'LICENSE.txt')}
{asset('Microsoft.VisualStudio.Services.Icons.Default', pkg['icon'])}
</Assets>
</PackageManifest>'''
types = {'.json': 'application/json', '.vsixmanifest': 'text/xml', '.md': 'text/markdown', '.txt': 'text/plain',
         '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml'}
content = '<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + \
    ''.join(f'<Default Extension="{e}" ContentType="{t}"/>' for e, t in types.items()) + '</Types>'
(root / "releases").mkdir(exist_ok=True)
target = root / "releases" / f"{pkg['name']}-{pkg['version']}.vsix"
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', content)
    z.writestr('extension.vsixmanifest', manifest)
    for source, name in files.items():
        z.write(root / source, 'extension/' + name)
print(target)
