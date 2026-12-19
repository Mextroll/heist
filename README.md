# HEIST – A Nagy Képcsere

Böngészős, tömegbe olvadós galériarablós partijáték. Three.js, szerver nélkül: a játékosok
WebRTC-n (P2P) kapcsolódnak, az oldal GitHub Pages-en fut.

## Futtatás helyben

```bash
npm start          # PowerShellben: npm.cmd start
```

- <http://localhost:8096> – éles P2P mód (internet kell a párosításhoz)
- <http://localhost:8096/?net=local> – offline teszt: több fül ugyanabban a böngészőben

Nincs `npm install`: a three.js és a Trystero CDN-ről (jsDelivr) töltődik.

```bash
npm test           # tömeg-szimuláció + host/kliens hálózati teszt
```

## Kiadás GitHub Pages-re

1. Új **publikus** repó GitHubon, a projekt feltöltése a `main` ágra.
2. Repó → **Settings → Pages → Source: GitHub Actions**.
3. Minden push után a `.github/workflows/pages.yml` lefuttatja a teszteket és kiteszi a `client/` mappát.
4. Az oldal címe: `https://<felhasználó>.github.io/<repó>/`

## Hogyan működik a multiplayer

- A szobát létrehozó játékos böngészője a **host**: ő futtatja a 100 NPC-t, a lobbyt, a szerepeket
  és a kör idejét (`client/shared/game.js`). Ha a host kilép, a meccsnek vége.
- A párosítás a [Trystero](https://github.com/dmotz/trystero) könyvtárral, nyilvános Nostr relay-eken
  megy; utána az adat közvetlenül a böngészők között utazik (WebRTC, titkosítva).
- A host 15 Hz-en tömörített bináris pillanatképet küld (~0,8 KB: 100 NPC + játékosok),
  a kliensek 110 ms késleltetéssel interpolálnak.
- A saját mozgást mindenki maga számolja és 20 Hz-en küldi (baráti játék → kliens-autoritatív mozgás).
- A host szimulációja Web Worker időzítővel ketyeg, így akkor is fut, ha a host átvált egy másik ablakra.

## A játék

**Szobakereső:** szoba létrehozásakor bejelölheted, hogy **nyilvános** legyen (a lobbyban a host később is átállíthatja). A nyilvános szobák a főmenü **„🔎 Nyílt szobák”** listájában látszanak (név, létszám, lobbyban / kör folyamatban), a **„⚡ Gyors csatlakozás”** a legtöbb emberrel váró, nem teli szobába dob be. Saját szerver nincs: a hostok egy közös P2P „hirdetőtáblán” (külön Trystero-szoba, `client/js/discovery.js`) jelzik 3 mp-enként, hogy léteznek; 10 mp csend után a szoba eltűnik a listából. Privát szobába továbbra is csak a kóddal lehet belépni.

**Kiegyensúlyozás:** a lobbyban alapból *automatikus létszám* van (kb. 1 őr jut 3 tolvajra, célpont = tolvajok + 1); ha a host kézzel állít, kikapcsol. A lobby **eredményjelzője** mutatja, eddig hány kört nyertek a tolvajok és az őrök – ebből látszik, merre kell hangolni. Padonként 2 hely van (bal és jobb fél, bármelyik oldalról le lehet ülni, de egy helyen csak egy ember); az NPC-k legfeljebb a helyek felét foglalják el. A termek bejárata fölött lógó táblák mutatják a nevüket.

**Festmények:** a múzeumban 21 saját készítésű akvarell lóg (`client/assets/festmenyek/`), mindegyiknek saját címe van (pl. „Vörösbegy az ágon”, „Ház a dombon”). A képek listája és címe a `client/shared/world.js` `ART` tömbjében van; új kép = új sor + új hely az `addPainting` hívásoknál. Amíg egy kép tölt, generált tartalékkép látszik.

**Szerepek és kinézet:** a lobbyban mindenki kiválaszt egy kinézetet a 6 típus közül (sapkás srác, kontyos néni, kopasz bácsi, hosszú hajú lány, barettes művész, tüskés hajú turista) – a 100 NPC is csak ebből a 6 típusból áll, így a tolvaj tényleg elvegyülhet. Hogy ki **tolvaj** és ki **őr**, azt a kör elején a játék sorsolja (annyi őr, amennyi a beállítás, de mindig marad tolvaj), és az Among Ushoz hasonlóan egy teljes képernyős felirat mutatja meg mindenkinek a szerepét és a csapattársait. Az őrök egyedi egyenruhát kapnak (sötétkék, tányérsapka, arany vállap és jelvény, fényvisszaverő karszalag).


**Olvadj be.** Sétálj, ülj le, nézd a képeket úgy, mintha értenél hozzá.
**Cseréld ki a remekművet.** Fotózd le, fesd meg kézzel a hamisítványt, vágd ki az eredetit, ragaszd be a helyére a hamisat.
**Tűnj el.** Tekerd fel a vásznat, és vidd ki a menekülő furgonhoz.

1. **Fotó** – a célpont előtt `C`
2. **Festés** – padon ülve `P`: a fotó alapján kell megfesteni; a host által beállított hasonlóság (alapból 55%, „Normál”) fölött fogadható el; a mérés az elrendezést, a színeket és a színarányokat nézi, a „Hol tér el?” gomb pirossal mutatja a hibás részeket
3. **Csere** – a célpont előtt **nyomva tartott** `E`: 4 mp kivágás + 2 mp beragasztás (a közelben hallani!)
4. **Menekítés** – a feltekert vászon látszik a hátadon; a furgonnál `E`. Ha jön az őr, `G`-vel eldobhatod, és később `F`-fel visszaveheted.

**Az őrök** nem fotóznak és nem festenek – helyette bárkit felkaphatnak (`F`), hiszen nem tudhatják, ki az igazi tolvaj:

- a vállon vitt figurát a cella ajtajánál `E`-vel bezárják, `G`-vel leteszik;
- ha **tolvaj** kerül a cellába, a rácsos ajtónál `E` – **kódzár** (logikai játék: minden tipp után 🟢 = jó szám jó helyen, 🟡 = jó szám rossz helyen). Minden újabb bezárással nehezebb: 1. 3 jegy / 8 tipp, 2. 4 jegy / 8 tipp, 3. 4 jegy / 6 tipp, 4.-től 5 jegy / 8 tipp. Ha elfogynak a tippek, a zár 20 mp-re beragad, és új kód jön. Egy **szabad társ** a cella előtt `E`-vel kívülről is megfejtheti (a bezártak legnehezebb szintjén) – akkor minden bezárt kijut;
- ha **ártatlan látogató**, az szomorú harsona, pánik a közelben és egy hibapont – a beállított számú tévedés után az őrt **kirúgják** (szellem lesz);
- a vállról gyors `Space`-nyomkodással lehet kicsúszni (kb. 7–8 mp; ha abbahagyod, a csík visszaesik). Ha sikerül, az őr hanyatt esik. Lökéssel vagy nekifutással nem lehet kiszabadítani a foglyot – a vivő őr csak megtántorodik;
- ha a tolvajnál feltekert vászon volt, az a földre esik, és bármelyik tolvaj felveheti (`F`).
- a földön heverő vásznat az **őr is felveheti** (`F`), és a kép helyén `E`-vel **visszaakaszthatja** az eredetit: a hamisítvány lekerül, és ennek a képnek a fotója és hamisítványa minden tolvajnál elvész – kezdhetik elölről. Vászonnal a kézben az őr nem kaphat fel senkit.

**Trükkök:**

- **Lökés** `Q` (6 mp töltés): aki előtted áll – látogató, tolvaj vagy őr –, hanyatt esik – kivéve azt az őrt, aki épp visz valakit: ő csak megtántorodik. Tolvajként nagyon feltűnő.
- **Nekifutás:** a rohanó őr, ha nekimegy valakinek, mindketten elesnek.
- **Futás-stamina:** `Shift` – a tolvaj kb. 6, az őr kb. 8 mp-ig bír egyfolytában futni; utána pihenni kell (a csík alul látszik).
- **Lopásriasztás:** 30 mp-cel egy csere után megszólal a riasztó, és mindenki megtudja, **melyik teremben** lóg hamisítvány – azt nem, hogy ki volt.
- **Vészkijárat:** az erkély hátsó falán nyitott ajtó – kisétálsz rajta, és lezuhansz a ház mögé. Ha a matracra esel, nagyot pattansz, máshol hasra esel (hangos, gyanús). A ház mögül a sövény oldalsó kiskapuin át jutsz a parkolóba.
- **Fingás:** a 3 m-en belüliek legyeznek is.

**Az őrök szeme:** az őrök semmilyen jelet nem kapnak, csak a saját szemükre hagyatkozhatnak. A tolvaj viszont tudja, ha lebukhatott: ha fut, ugrál, lök vagy kivág/beragaszt, és egy 20 m-en belüli, falon át nem takart őr épp látja, „👀 Egy őr látta!” jelzést kap.

A tolvajok nyernek, ha minden célpont a furgonban van, vagy ha minden őrt kirúgtak; az őrök, ha minden tolvaj a cellában ül, vagy ha lejár az idő.

## Kör vége, súgó

- A kör végén **összefoglaló**: vicces díjak (Mesterhamisító, Futár, Sasszem, Műkincsmentő, Rossz embert fogott, Gázművész…), a **hamisítványok galériája** (eredeti ↔ megfestett, ki festette, hány %), és játékosonkénti statisztika. A lobbyban a „📊 Előző kör” gombbal újra megnyitható.
- **❓ Hogyan játszd?** a menüben és a lobbyban; az első körben szerepenként 3 tipp villan fel.

## Hang (proximity voice)

- A lobbyban **🎤 Mikrofon bekapcsolása** (a böngésző egyszer engedélyt kér). Mikrofon nélkül is hallod a többieket.
- A közeledben lévőket hallod: 3 m-ig tisztán, 15 m-ig halkulva, térben (bal/jobb); fal mögül tompán. A lobbyban és a kör végén mindenki mindenkit hall.
- Alapból nyitott mikrofon, **[V]** némítás – vagy „Nyomva beszélek” módban [V] nyomva tartva.
- **Őr-rádió [R]** (nyomva): minden őr hallja, távolságtól függetlenül, recsegve; a tolvajok csak akkor, ha ott állnak mellette.
- **Szellem mód:** a kirúgott őr láthatatlanul repül (Space fel, C le, falakon át); az élők nem hallják, a szellemek egymást mindig.
- A lobby névsorában 🔊 jelzi, ki beszél, és mindenki hangereje külön állítható; játék közben a csapattársak neve mellett jelenik meg a 🔊.
- Csak online (P2P) módban működik, a helyi `?net=local` tesztben nincs hangátvitel. Mindenki mindenkivel közvetlenül kapcsolódik, ez 6–8 főig kényelmes.

## Irányítás

| Gomb | Mit csinál |
|---|---|
| WASD | séta (az NPC-k tempójában) |
| Shift | futás – **gyanús!** |
| Space | ugrás – **gyanús!** (boing) · az őr vállán: kapálózás |
| E | **használ:** leülés / kép nézegetése / csere (nyomva) / leadás a furgonnál / a cella kódzára kívülről · **őr:** cellába zárás / az eredeti visszaakasztása · **cellában:** kódzár |
| F | **felvesz:** a földön heverő vászon · **őr:** ember felkapása |
| G | **eldob:** a nálad lévő vászon · **őr:** leteszi, akit visz |
| C | fotó (csak tolvaj) |
| P | hamisítvány festése (padon ülve, csak tolvaj) |
| B | 💨 a 7 m-en belüli látogatók odanéznek (10 mp töltési idő) |
| Q | lökés (6 mp töltési idő) |
| V | mikrofon némítás (vagy nyomva beszélés) |
| R | őr-rádió (nyomva) |
| Egér | kamera, görgő: zoom |
| Esc | egér elengedése |

A hangok kódból generálódnak (WebAudio, nincs hangfájl). A menüben és a lobbyban a **🔊 Hangerő** alatt külön állítható a fő hangerő, az effektek, a háttér (múzeumi moraj, 0-ra húzva kikapcsol) és a beszéd; a grafikai szint a menüben.

## Szerkezet

```
server.js                  helyi statikus szerver (csak fejlesztéshez)
client/                    ← EZ a weboldal (GitHub Pages ezt teszi ki)
  index.html, style.css
  js/main.js               renderer, menü/lobby/játék állapotok, interpoláció, HUD
  js/session.js            host- és kliens-oldali üzenetkezelés (DOM-mentes)
  js/net.js                Trystero (P2P) + BroadcastChannel (offline) + háttér-időzítő
  js/player.js             a saját játékos mozgása, interakciói, rablás-lépései, gyanúmérő
  js/paint.js              festő minijáték
  js/similarity.js         hasonlóság-mérés (elrendezés, színek, színarányok)
  js/lockpick.js           zárfeltörő minijáték a cellában
  js/voice.js              proximity voice + rádió (WebRTC streamek → WebAudio)
  shared/voicemix.js       ki kit hall (távolság, falak, rádió, szellemek)
  js/audio.js              generált hangok, térbeli hangzás, zengetés
  js/character.js          instancolt rajzfilmes figurák, őr egyenruha, animáció
  js/level.js, art.js, toon.js   pálya, festmények betöltése, cel-shading anyagok
  assets/festmenyek/       a 21 festmény (600×800 JPG)
  shared/                  host és tesztek által is használt logika
    game.js                HostGame: lobby, szerepek, beállítások, kör
    protocol.js            bináris pillanatkép, szobakód
    world.js, physics.js, nav.js, npc.js, rng.js
tests/                     npm test
.github/workflows/pages.yml
```

## Ütemterv

1. ✅ Váz, galéria, irányítás, NPC tömeg
2. ✅ P2P multiplayer, lobby, szerepek, kör, GitHub Pages
3. ✅ Lopás: fotó → festés → kivágás/csere → furgon, hangok, nézési pózok
4. ✅ Őr: felkapás, cipelés, cella + kódzár, téves letartóztatás → pánik, kirúgás
5. ✅ Trükkök: lökés, nekifutás, kódzáras szabadítás kívülről, emeleti vészkijárat + matrac, legyezés
6. ✅ Proximity voice, őr-rádió, szellem mód
7. ✅ Csiszolás: kör végi összefoglaló + galéria, súgó és tippek
