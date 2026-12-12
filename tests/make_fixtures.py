"""Small synthetic APKGs: legacy + modern, same notes and bundled media."""
import io
import json
from pathlib import Path
import sqlite3
import struct
import tempfile
import wave
import zipfile

HERE = Path(__file__).resolve().parent


def varint(n):
    out = bytearray()
    while n > 127:
        out.append((n & 127) | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def pb(n, value):
    if isinstance(value, int):
        return varint(n << 3) + varint(value)
    if isinstance(value, str):
        value = value.encode()
    return varint((n << 3) | 2) + varint(len(value)) + value


def make(destination=None):
    destination = Path(destination or HERE / 'fixtures')
    destination.mkdir(exist_ok=True, parents=True)
    png = (HERE.parent / 'app' / 'icon-192.png').read_bytes()
    audio = io.BytesIO()
    with wave.open(audio, 'wb') as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(8000)
        f.writeframes(b'\x00\x00' * 1600)
    media = {'picture.png': png, 'hello.wav': audio.getvalue()}
    models = {
        '10': {'name':'Basic and reverse', 'type':0, 'css':'.card {font-size:24px;} .sample {color:#587144}', 'flds':[{'name':'Front'},{'name':'Back'}], 'tmpls':[
            {'name':'Forward','qfmt':'{{#Front}}<div class="sample">{{Front}}</div>{{/Front}}','afmt':'{{FrontSide}}<hr>{{Back}}'},
            {'name':'Reverse','qfmt':'{{Back}}','afmt':'{{FrontSide}}<hr>{{Front}}'}]},
        '11': {'name':'Cloze', 'type':1, 'css':'.cloze{color:green}', 'flds':[{'name':'Text'},{'name':'Extra'}], 'tmpls':[{'name':'Cloze','qfmt':'{{cloze:Text}}','afmt':'{{cloze:Text}}<hr>{{Extra}}'}]},
        '12': {'name':'Untrusted basic', 'type':0, 'css':'.card{background-image:url(https://example.com/tracker)}', 'flds':[{'name':'Front'},{'name':'Back'}], 'tmpls':[{'name':'Card','qfmt':'{{Front}}','afmt':'{{Back}}'}]},
    }
    decks = {'20':{'name':'English · Test'}, '21':{'name':'English · Test::Cloze'}}
    for modern in [False, True]:
        with tempfile.TemporaryDirectory() as tmp:
            dbpath = Path(tmp) / 'collection.sqlite'
            db = sqlite3.connect(dbpath)
            db.executescript('''
                CREATE TABLE col (id INTEGER, models TEXT, decks TEXT);
                CREATE TABLE notes (id INTEGER, guid TEXT, mid INTEGER, flds TEXT, tags TEXT);
                CREATE TABLE cards (id INTEGER, nid INTEGER, did INTEGER, ord INTEGER, queue INTEGER);
            ''')
            if modern:
                db.executescript('''CREATE TABLE notetypes(id INTEGER, name TEXT, config BLOB);
                    CREATE TABLE fields(ntid INTEGER, ord INTEGER, name TEXT);
                    CREATE TABLE templates(ntid INTEGER, ord INTEGER, name TEXT, config BLOB);
                    CREATE TABLE decks(id INTEGER, name TEXT);''')
                for mid, model in models.items():
                    config = pb(1, model['type']) + pb(3, model['css'])
                    db.execute('INSERT INTO notetypes VALUES(?,?,?)', (int(mid),model['name'],config))
                    for i, field in enumerate(model['flds']):
                        db.execute('INSERT INTO fields VALUES(?,?,?)', (int(mid),i,field['name']))
                    for i, t in enumerate(model['tmpls']):
                        db.execute('INSERT INTO templates VALUES(?,?,?,?)', (int(mid),i,t['name'],pb(1,t['qfmt'])+pb(2,t['afmt'])))
                for did, deck in decks.items():
                    db.execute('INSERT INTO decks VALUES(?,?)', (int(did),deck['name'].replace('::','\x1f')))
                db.execute('INSERT INTO col VALUES(1,?,?)', ('{}','{}'))
            else:
                db.execute('INSERT INTO col VALUES(1,?,?)', (json.dumps(models),json.dumps(decks)))
            notes = [(1,'guid-hello',10,'hello\x1fпривет<img src="picture.png">[sound:hello.wav]','english'),
                     (2,'guid-cloze',11,'I {{c1::love::verb}} {{c2::English}}.\x1fAn example.',''),
                     (3,'guid-xss',12,'Safe text<script>parent.window.pwned=1</script><img src="https://example.com/tracker" onerror="parent.window.pwned=2"><iframe src="https://example.com"></iframe><div style="background:url(https://example.com/css)">Local only</div>\x1fSafe answer',''),
                     (4,'guid-suspended',10,'suspended\x1fshould not appear','')]
            db.executemany('INSERT INTO notes VALUES(?,?,?,?,?)', notes)
            db.executemany('INSERT INTO cards VALUES(?,?,?,?,?)', [(1,1,20,0,0),(2,1,20,1,0),(3,2,21,0,0),(4,2,21,1,0),(5,3,20,0,0),(6,4,20,0,-1)])
            db.commit(); db.close()
            collection = dbpath.read_bytes()
        path = destination / ('modern.apkg' if modern else 'legacy.apkg')
        with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_DEFLATED) as z:
            if modern:
                try:
                    from compression.zstd import compress
                except ImportError:
                    print('Modern fixture requires Python 3.14 compression.zstd; skipped.')
                    continue
                z.writestr('meta', pb(1,3))
                z.writestr('collection.anki21b', compress(collection))
                # Dummy legacy database must never win over modern collection.
                z.writestr('collection.anki2', b'not the real collection')
                index = b''
                for i,(name, content) in enumerate(media.items()):
                    index += pb(1,pb(1,name)+pb(2,len(content)))
                    z.writestr(str(i), compress(content))
                z.writestr('media', compress(index))
            else:
                z.writestr('collection.anki2', collection)
                z.writestr('media', json.dumps({str(i):name for i,name in enumerate(media)}))
                for i,content in enumerate(media.values()):
                    z.writestr(str(i), content)
        print(path)
    # Weekly export: all IDs change, translation is corrected, one word is new,
    # old cards disappear from the file, and an image reuses its old filename.
    with zipfile.ZipFile(destination / 'legacy.apkg') as z:
        collection = z.read('collection.anki2')
        old_audio = z.read('1')
    db = sqlite3.connect(':memory:')
    db.deserialize(collection)
    rebuilt = {str(int(mid)+100):model for mid,model in models.items()}
    db.execute('UPDATE col SET models=?,decks=?', (json.dumps(rebuilt),json.dumps({'220':{'name':'Teacher v2'},'221':{'name':'Teacher v2::Cloze'}})))
    db.execute('UPDATE notes SET mid=mid+100,guid=\'rebuilt-\'||guid')
    db.execute('UPDATE cards SET did=did+200')
    db.execute('UPDATE notes SET flds=? WHERE id=1', ('<b>hello</b>\x1fздравствуй<img src="picture.png">[sound:hello.wav]',))
    db.execute('DELETE FROM cards WHERE nid IN (3,4)')
    db.execute('DELETE FROM notes WHERE id IN (3,4)')
    db.execute('INSERT INTO notes VALUES(5,?,?,?,?)', ('new-guid',110,'good morning\x1fдоброе утро<img src="picture.png">',''))
    db.execute('INSERT INTO cards VALUES(7,5,220,0,0)')
    db.execute('INSERT INTO notes VALUES(6,?,?,?,?)', ('duplicate-guid',110,'<b>hello</b>\x1fздравствуй<img src="picture.png">[sound:hello.wav]',''))
    db.execute('INSERT INTO cards VALUES(8,6,220,0,0)')
    db.commit()
    with zipfile.ZipFile(destination / 'weekly.apkg','w',compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('collection.anki2',db.serialize())
        z.writestr('media',json.dumps({'0':'picture.png','1':'hello.wav'}))
        z.writestr('0',(HERE.parent / 'app' / 'icon-512.png').read_bytes())
        z.writestr('1',old_audio)
    db.close()
    print(destination / 'weekly.apkg')
    return destination


if __name__ == '__main__':
    make()
