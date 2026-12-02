"""Build the itch.io upload with your server address baked in.
Usage:  python3 make_itch.py https://ringout-rumble.onrender.com
Creates ringout-rumble-itch.zip (index.html inside) next to this file."""
import sys,zipfile,pathlib,re
if len(sys.argv)!=2 or not re.match(r'^https?://[\w.-]+(:\d+)?/?$',sys.argv[1]):
    sys.exit('Give your server address, e.g.  python3 make_itch.py https://ringout-rumble.onrender.com')
ws=re.sub(r'^http','ws',sys.argv[1].rstrip('/'))
here=pathlib.Path(__file__).parent;html=(here/'public'/'index.html').read_text()
assert html.count("const SERVER_URL='';")==1,'SERVER_URL line not found'
html=html.replace("const SERVER_URL='';",f"const SERVER_URL='{ws}';")
out=here/'ringout-rumble-itch.zip'
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:z.writestr('index.html',html)
print('Wrote',out,'with server',ws)
