# Új lakás vagy ház bekötése: átadó és kérdőív

Ez a fájl egy új helyszín (lakás, ház, iroda) energia-dashboardjának indítókészlete. Az F27
(kiadott lakás, Budapest) és az O2B (saját otthon, két szint) tapasztalataiból készült.
Egy új Claude-munkamenet ezzel kezd: **először végigkérdezi a tulajt**, és csak a válaszok után
épít. A végeredmény ugyanaz a motor, mint az F27-nél és az O2B-nél: Tuya-adatgyűjtés, saját
Supabase-adatbázis, játékos térkép, riasztások, esti levél, igény szerint távvezérlés.

> **A repó publikus.** Ebbe a fájlba és a `sites/<id>/` mappába soha nem kerül pontos cím,
> utcanév, családnév, számla- vagy mérőszám (csak az utolsó 4 jegy), foglalási adat, jelszó,
> kulcs vagy Wi-Fi-jelszó. A privát részleteket a tulaj a saját, nem publikus brief-példányában
> tartja, és a munkamenet elején feltöltheti.

---

## 1. Utasítás a Claude-munkamenetnek

1. **Kérdezz, mielőtt építesz.** A 3. fejezet blokkjait sorban menj végig, blokkonként egy
   `AskUserQuestion` hívással (egy hívásban legfeljebb 4 kérdés; ahol több van, bontsd két
   hívásra). Ahol a kérdés szabad szöveges (lista, méret, leírás), kérd üzenetben, és várj a
   válaszra. Ami a tulaj fotóiból, alaprajzából, számláiból kiolvasható, azt olvasd ki, és csak
   megerősítést kérj.
2. **Minden blokk után foglald össze 3-6 sorban**, amit megtudtál, és kérdezd meg, jó-e. Utána
   írd be a helyére (`sites/<id>/site.json`, `sites/<id>/devices.json`, a helyszín saját
   `CLAUDE`-brief fejezete). Ami privát, az nem a repóba megy.
3. **Titkot soha ne kérj a chatben** (jelszó, API-kulcs, token, iCal-link). Ezek a GitHub
   Secretsbe vagy a Supabase függvény-titkai közé mennek; a tulajnak mondd meg, hová és milyen
   néven tegye.
4. **Ha egy válasz hiányzik**, ne találj ki semmit: írd a "Nyitott kérdések" közé, és menj tovább.
   A kötelező minimum az élesítéshez: A, D, F, H és L blokk.
5. **Biztonsági kérdésnél állj meg** (nagy terhelést kapcsoló okoskapcsoló, gáz, felügyelet
   nélküli vezérlés): előbb a tulaj döntsön, és a 4. fejezet kapcsolási szabályai mindig élnek.
6. A tulajjal a nyelve szerint beszélj (az eddigi helyszíneken magyar, élénk, közvetlen hangnem,
   **em dash soha**).
7. Ha a tulaj már egyszer válaszolt egy kérdésre (például egy korábbi helyszínnél, és azt mondja:
   "ugyanúgy, mint az F27-nél"), vedd át onnan, és csak az eltérést kérdezd.

---

## 2. Mit kap a tulaj a végén

| Rész | Mit csinál | Hol van a kód |
|---|---|---|
| Eszközfelderítés | A Smart Life otthon eszközeit párosítja a térkép számaival | `f27/discover.py`, `discover*.yml` |
| Gyors adatgyűjtés | 5-10 percenként eszközállapot, ajtó- és ablaknapló, élő riasztás | `supabase/functions/collect` (pg_cron) |
| Lassú adatgyűjtés | Órás összesítők, időjárás, napi kWh, elemek, esti levél | `f27/collect.py`, `collect.yml` (30 percenként) |
| Térkép | Játékos, izometrikus alaprajz élő értékekkel, tanácsadó figurával | `web/` (F27), `web/o2b/` (O2B mintája) |
| Riasztások | Hőfok-határok, nyitott ablak fűtés közben, üres lakás mód, push | `f27/alerts.py`, `docs/riasztasok.md` |
| Esti levél | Napi összefoglaló, költség, teendők, hőmérők, elemek | `f27/digest.py` |
| Elemcsere-becslés | Minden elemes eszközre dátumtartomány, push 14 nappal előtte | `f27/battery.py`, `web/js/battery.js` |
| Foglaltság | Airbnb és Booking iCal, valószínűleg üres napok | `f27/bookings.py` |
| Vezérlés (ha kéri) | Kapcsolás, időzítés, ütemezés megerősítéssel, 3 mp-es zárral | `supabase/functions/control`, `docs/kapcsolas.md` |
| Hozzáférések | Tulaj, családtag, takarító, megtekintő, lejáró bemutató link | `web/js/access.js`, `supabase/functions/users` |
| Robotporszívó (ha van) | Állapot, hibák, szobák, időzítés, élő útvonal | `f27/robots.py`, `docs/robotok.md` |

---

## 3. Kérdőív

Minden kérdés mellett zárójelben, hová kerül a válasz.

### A. Alapok (kötelező)

1. Mi a helyszín rövid jele (2-4 betű, pl. F27, O2B)? Ez lesz a mappanév, a push és a levél
   címe. (`site.json`: `id`, `tag`, `brand`)
2. Milyen helyszín: rövid távú kiadás (Airbnb, Booking), hosszú távú bérlet, saját otthon,
   iroda, családi ház? (meghatározza a jelenlét-forrást és a riasztásokat)
3. Ki használja a dashboardot (tulaj, család, takarító, ügyfél), és milyen nyelven?
4. Melyik város és kerület? Pontos cím nem kell, a kerület elég az időjáráshoz.
   (`site.json`: `location` kerületi pontossággal, `timezone`)
5. Mi a fő cél: költségcsökkentés, komfort, felügyelet (ablak, fagy, szivárgás), vendégek
   túlfűtésének megfékezése, vagy több egyszerre? Mi a legnagyobb gond most?
6. Ügyfélnél: ki fizet, milyen konstrukcióban (egyszeri díj, havidíj), és ki a kapcsolattartó?
   (privát, nem a repóba)

### B. Az épület

1. Alapterület, szintek száma, belmagasság? (a belmagasság számít: magas teremben a polcon lévő
   hőmérő 1-2 °C-kal melegebbet mér)
2. Építés éve, falazat, nyílászárók (anyag, üvegezés, év), szigetelés?
3. Van alaprajz (hirdetés, terv, kézi rajz)? Kérd feltöltésre, és kérdezd meg, merre van rajta
   az észak (nyíl vagy utca iránya). (`site.json`: `plan_north_deg`; a térkép iránytűje és a nap
   útja ebből számol)
4. Melyik oldal néz utcára, udvarra, kertre? Hol süt be a nap délelőtt és délután?
5. Kérj fotókat minden helyiségről (bútorok, padló, falszínek, ablakok): a térkép ezek alapján
   készül fotóhűre. Mi a jellegzetes tárgy, amit mindenképp lásson a térképen?

### C. Helyiségek

1. Sorold fel a helyiségeket: név, kb. méret (m vagy m²), szint, ablakok száma és iránya.
2. Melyik helyiség privát vagy zárt (tároló, tulaj szobája)? Ezek a térképen megjelennek, de a
   vendégnek szóló szövegek nem hivatkoznak rájuk.
3. Mely helyiségek között van ajtó, ami nyitva-zárva számít a fűtésben (pl. kétszárnyú ajtó két
   szoba között)?

### D. Fűtés, hűtés, melegvíz (kötelező)

1. Milyen hőforrások vannak? (gázkazán radiátorokkal, gázkonvektor, cserépkályha, villanyradiátor,
   klíma, hőszivattyú, padlófűtés, fali fűtőpanel) Helyiségenként melyik fűt?
2. Melyik a legolcsóbb, és melyiket akarja a tulaj alapfűtésnek? Fűtsünk-e télen klímával?
   (F27: a tulaj döntése, hogy az alap a gáz, télen nincs klímás fűtés; a hőtárolós kályha
   hőegységenként kb. négyszer annyiba került, mint a gáz, ezt a mérés igazolta.)
3. Van termosztát? Milyen márka, okos-e, melyik szobában mér, van-e hozzá API?
   (O2B: Computherm Wi-Fi, nyilvános API nélkül, ezért nem olvassuk.)
4. Radiátorfejek: kézi vagy termosztatikus? Van radiátor, ami el van zárva? (O2B: épp a
   termosztát szobájában volt 0-n, így a többi szoba túlfűtött.)
5. Melegvíz: villanybojler (hány liter, milyen körön, kapcsolható-e), gázkombi, átfolyós?
   Ismert a bojler hőfoka?
6. Klíma: márka, teljesítmény, hány beltéri, hogyan vezérelhető (IR, Wi-Fi, gyári app)?
   Melyik körön van, és van-e ugyanazon a körön más is? (F27: a klíma körén a konyhai elszívó is.)
7. Van nagy terhelés okoskapcsolóval vagy világítási kapcsolóval kapcsolva (kályha, radiátor
   3 kW körül)? **Ha igen: biztonsági pont, lásd 4. fejezet.**
8. Ki és hogyan állítja a fűtést most (vendég, takarító, tulaj, időzítő)? Mit tekergetnek a
   vendégek?

### E. Energia, mérők, tarifák

1. Villany: hány mérő (általános, vezérelt/éjszakai, H-tarifa), mi van melyiken? Szolgáltató,
   tarifa, kedvezményes keret?
2. Gáz: van-e, mérő típusa, tarifa? Víz: saját mérő vagy közös?
3. Számlák: feltölti őket, vagy hozzáférhetünk a postafiókhoz (csak olvasás, csak erre a
   helyszínre)? Hány év visszamenőleg? (a repóba csak összesítés kerül)
4. Mérőállások: van friss, dátumos fotó? Hajlandó-e havonta fotózni? (**Egyeztetési szabály:**
   valós pont csak a leolvasott, a diktált és a dátumos fotó; a becsült számla soha.)
   (`sites/<id>/meter_readings.json`, csak az utolsó 4 jegy)
5. Mely áramkörök mérnek már okos kismegszakítóval vagy konnektorral? Mi nincs mérve, ami
   érdekes lenne (bojler, főzőlap, kályha, klíma)?

### F. Okos eszközök (kötelező)

1. Melyik appban vannak az eszközök (Smart Life / Tuya, Xiaomi, saját gyártói app)? Ugyanaz a
   fiók, mint a meglévő helyszíneké? Mi az otthon neve az appban? (`site.json`: `smartlife_home`)
2. Sorold fel az eszközöket az app szerinti pontos névvel: típus, helyiség, pontos hely, magasság
   (hőmérőnél), táp (elem, USB, hálózat), protokoll (Wi-Fi, Zigbee, BT). Kérj fotót a helyükről.
   (`sites/<id>/devices.json`: `pink`, `role`, `room`, `label`, `exact`, `pos`, `height_m`,
   `battery` vagy `powered`)
3. Van Zigbee gateway? Hol van? (A Zigbee érzékelők gyakrabban és megbízhatóbban jelentenek, a
   Wi-Fi-s elemes hőmérők sokat alszanak; minden hőmérő csak változáskor jelent, órákig
   hallgathat, ez nem hiba.)
4. Melyik elemes eszközben mikor volt utoljára elemcsere? (enélkül az elemcsere-becslés az első
   hetekben csak profilból dolgozik; `battery_installed`)
5. Van az appban régi, offline vagy tönkrement eszköz azonos néven? (a felderítés a `sub` és a
   `prefer_online` szűrővel választ, de jobb tudni)
6. Robotporszívó, füst- vagy CO-érzékelő, szivárgásérzékelő, mozgásérzékelő, okos zár van?
7. Mit venne még a tulaj (keret)? Ajánlható: mérőbilincs a főmérőkre, gázmérő-leolvasó,
   CO-érzékelő gázkészülék mellé, szivárgásérzékelő a bojler és a mosógép alá, kontaktor a nagy
   terhelésekhez.

### G. Jelenlét és foglaltság

1. Rövid távú kiadásnál: Airbnb és Booking iCal-exportja (a linket **GitHub Secretbe** kell tenni,
   `<ID>_AIRBNB_ICAL_URL`, `<ID>_BOOKING_ICAL_URL`, nem a chatbe), más csatorna, közvetlen foglalás?
2. Be- és kijelentkezés hivatalos ideje, és mikor mennek ténylegesen a vendégek?
3. Van takarító? Mikor jön, szellőztet-e (meddig), állít-e a fűtésen, bevonható-e érkezés előtti
   teendőkbe?
4. Saját otthonnál: mozgásérzékelő, háziállat (a háziállat mozgást jelez, ilyenkor a mozgás nem
   riaszt), napirend?
5. **Védőszabály (F27 tanulság):** a foglalási exportok nem mutatnak mindent (a Booking a
   kijelentkezés napján már kihagyja a foglalást, az Airbnb export a Bookingról szinkronizált
   napokat nem tartalmazza). Üres napot csak akkor mondunk, ha minden naptár friss. Elfogadja ezt
   a tulaj, vagy szigorúbb szabályt kér?

### H. Komfort és riasztások (kötelező)

1. Célhőfok nappal, este, éjjel, és üres lakásban (temperálás)? (`site.json`: `comfort`)
2. Mire kér riasztást: túl hideg, túl meleg, nyitott ablak fűtés vagy klíma közben, fagyveszély,
   lemerült elem, eszköz offline, robot elakadt? Melyik szobára milyen határral?
3. Üres lakásban is kér-e komfort-riasztást? (F27: nem, csak fagy 10 °C alatt és túlmelegedés
   30 °C fölött, a nyitott ablak csak egy óra után.)
4. Csatornák: push (ntfy témanév a GitHub Secretben), e-mail (SMTP-titkok), WhatsApp? Csendes
   időszak kell? (F27: nincs csendes időszak.)
5. Esti összefoglaló levél: kér-e, hány órakor, kinek, milyen stílusban?

### I. Vezérlés

1. Csak olvasunk, vagy kapcsolunk is? Melyik eszközt (bojler, lámpa, konnektor, klíma IR,
   kályhafokozat)? Ki kapcsolhat (tulaj, családtag)?
2. Kér-e automatikát (pl. bojler KI üres napokon, BE 3,5 órával érkezés előtt; kályha-szabályzó
   a becsült hőfok szerint), vagy csak javaslatot?
3. Mi a teendő, ha a vendég kézzel átkapcsol? (F27: a vendég bekapcsolását legalább 4 óráig nem
   bíráljuk felül, a tulaj kapcsolása mindig nyer.)
4. Vannak a tulajnak saját időzítői az appban, amelyeket meg kell hagyni?

### J. Hozzáférések

1. Kik kapnak belépést, milyen szerepkörrel: tulaj, családtag (lát és kapcsol), takarító (lát,
   a foglalásokat is), megtekintő (csak lát)? A felhasználókat a tulaj a térképen veszi fel,
   jelszót a chatbe senki nem ír.
2. Kell-e lejáró, csak olvasó bemutató link (59:59, 1, 7 vagy 30 nap; egy eszközhöz kötődik,
   visszavonható)?

### K. A térkép stílusa

1. Játékos, izometrikus babaház-térkép (mint az F27 és az O2B), vagy egyszerű alaprajz?
2. Ki legyen a tanácsadó figura? (F27: a lakás névadó zöld széke; O2B: Pamutka, a ház macskája.)
   Neve, kinézete, kedvenc helye? (`site.json`: `advisor`)
3. Milyen hangulat, színek, évszakos dekor (karácsonyfa stb.)?
4. Telefonon vagy gépen nézi többet?

### L. Infrastruktúra (kötelező)

1. Ugyanebben a repóban (`sites/<id>/`, `web/<id>/`, saját URL alútvonalon) vagy külön repóban
   legyen? (ügyfélnél inkább külön)
2. Supabase: új projekt kell (régió Frankfurt). **Az ingyenes csomagban egy szervezetben csak 2
   aktív projekt lehet, és az F27 meg az O2B már ezt használja:** új Supabase-szervezet vagy
   fizetős csomag kell. Ki hozza létre, kié a fiók?
3. Tuya IoT: ugyanaz a felhőprojekt, vagy új? (A próbaidő lejár, a hosszabbítást időben kérni
   kell az IoT Core sorban, különben minden adatgyűjtés és kapcsolás leáll: F27, 2026.12.08.)
4. GitHub Pages / domain: saját domain kell?
5. Mentés: a meglévő Kali-mentés vigye-e ezt is (Supabase-projekt, repó, titkok a
   KeePassXC-be)?

---

## 4. Állandó szabályok, amelyeket az új helyszín is örököl

**Kapcsolás (minden vezérlésre kötelező):**
- Soha nem kapcsolunk egyszerre több eszközt; bármely két kapcsolás között legalább 3 mp, ugyanazon
  eszköz ki és be között is. Sűrű, ismételgetett kapcsolás nincs.
- Többfokozatú fűtést soha nem kapcsolunk egyszerre minden fokozatra (se be, se ki).
- Nagy (kb. 2-3 kW-os, tartós) terhelést világítási okoskapcsoló közvetlenül ne kapcsoljon:
  előbb kontaktor vagy mérős relé az elosztóba, villanyszerelő szerelje. Amíg ez nincs, az
  automatika ezt csak a tulaj kifejezett kérésére és óvatosan kapcsolja.
- A tulaj appból végzett kapcsolása és saját időzítői mindig nyernek.

**Adatvédelem (publikus repó):**
- Minden Tuyából jövő adat csak titkosítva kerülhet a repóba (`data/<id>/*.enc`, AES-256-GCM).
  Eszközazonosító, kulcs, mérés, nyitásállapot nyíltan soha.
- Az Actions-log publikus: oda csak darabszám és OK/HIBA.
- Bemutató linknél csak a token SHA-256 lenyomata kerül az adatbázisba.

**GitHub Actions:**
- Ütemezett futás legfeljebb 30 percenként, futásonként 10 percen belül, láncolás és ütemezett
  adat-push nélkül. Ami folyamatos, az a Supabase pg_cron + Edge Function.

**Felületek (minden dashboardon):**
- Minden felugró ablak bezárható (✕, Esc, ahol értelmes, a térképre koppintás).
- A címsor-betű a Quest Display (a Lilita One-ból hiányzik az ő ű Ő Ű).
- Tájolt iránytű a nap mai útjával, napkelte, napnyugta, holnapi min/max; az égen a nap és a
  hold a valódi helyén.
- Az offline eszközök alapból rejtve, egy kapcsolóval mutathatók.
- A tanácsadó figura megfogható, arrébb tehető, alszik, koppintásra ébred, a buborék a
  szöveghez méreteződik.

**Működés:**
- A kijelzésnél a mérés dönt, nem a kapcsoló állása (BE, de nem vesz fel áramot = feltöltött,
  nem fűt).
- Időnként emlékeztesd a tulajt: van-e még bekötendő okos eszköz.
- A munkamenet-keret és a tulaj modell-utasításai a helyszín briefjében.

---

## 5. Lépések a válaszok után (sorrendben)

1. `sites/<id>/site.json` és `sites/<id>/devices.json` a kérdőív alapján (minta:
   `sites/o2b/`), privát részletek nélkül. A teszt (`tests/`) őrzi, hogy cím és családnév ne
   kerüljön bele.
2. Supabase-projekt, teljes séma: `supabase/setup_all.sql`, utána a 019-022-es migrációk
   (`supabase/migrations/`), owner-felhasználó, idegen regisztráció KI. Lépésenként:
   `docs/o2b-setup.md`. Kulcsok: `<ID>_SUPABASE_URL`, `<ID>_SUPABASE_PUBLISHABLE_KEY`
   (Variables), `<ID>_SUPABASE_SECRET_KEY` (Secret).
3. A workflow-k `target` listájába az új jel (`collect-edge-deploy.yml`, `supabase-migrate.yml`,
   `share-link.yml`, `access-deploy.yml`, `control-deploy.yml`), saját felderítő és ellenőrző
   workflow a `discover-o2b.yml` és a `supabase-check-o2b.yml` mintájára
   (`F27_SITE_CONFIG=sites/<id>/site.json`).
4. Eszközfelderítés, a párosítás ellenőrzése a tulajjal (melyik szám melyik eszköz), utána
   gyors gyűjtés telepítése (5 vagy 10 perc, a Tuya-keret szerint).
5. Térkép: `web/<id>/` a meglévő motorral, a fotók és az alaprajz szerint; a tulaj képernyőképei
   alapján körökben javítva. Playwright-ellenőrzés: feliratátfedés, minden ablak bezárható,
   telefonos nézet (iPhone 13, SE).
6. Riasztások, esti levél, elemfigyelés bekapcsolása; próba-push.
7. Hozzáférések telepítése, felhasználók felvétele a tulaj által.
8. Ha kér vezérlést: `control` függvény, előbb egyszeri, kézi teszt (BE, igazolás a mért
   teljesítményből, KI), csak utána bármilyen automatika.
9. Állapotjegyzet a helyszín briefjébe, commit, push.

---

## 6. Tanulságok az eddigi helyszínekből (érdemes előre megkérdezni vagy ellenőrizni)

- **A legdrágább hőforrás gyakran a legkényelmesebb.** F27: a hőtárolós cserépkályha vezérelt
  áramon, a kedvezményes keret fölött kb. négyszer annyi forint egy kWh hőért, mint a gáz.
- **A hőtárolós fűtést előre kell vezérelni:** a hatás 3-5 óra késéssel jön, lekapcsolás után
  2-3 óráig még alig hűl. A döntés a néhány órával későbbi, becsült hőfokon alapul.
- **A gázkészülék állása legalább annyit számít, mint a villanyfűtés**, de a vendégek tekergetik.
  Kézi állításnál vezess naplót (`config/gas_settings.json` mintájára).
- **A felhős cron kihagy:** a GitHub ütemezése napi 1-2 futásra ritkulhat, ezért a gyors rész
  a Supabase-ben fut.
- **A kismegszakító kb. 30 mp késéssel jelenti a teljesítményt**; kikapcsolás után a kapcsoló
  állása a megbízható, nem az utolsó W-érték.
- **Hideg víz felfűtése villanybojlerrel kb. 3,5 óra** (120 l): érkezés előtt időben be kell
  kapcsolni.
- **Elemek:** a gombelem százaléka feszültségből jön, hidegben leesik; élettartamot csak ismert
  betételi naptól lehet tanulni. A tulajtól kérdezd meg, mikor cserélt utoljára.
- **Hőmérő-magasság:** magas belmagasságnál a polcon lévő hőmérő melegebbet mér; a döntéshez a
  tartózkodási magasságú (1-1,5 m) hőmérő a viszonyítási pont.
- **Üres lakásban** a komfort-riasztás csak zaj; a fagy és a túlmelegedés marad.
- **Szolgáltatói számlák:** a becsült részszámlák nagyot tévedhetnek; csak leolvasott, diktált
  és dátumos fotós pontot veszünk idősorba.

---

## 7. Sablonok

`sites/<id>/site.json` váza (a mezők jelentése: `f27/site.py`, teljes minta: `sites/o2b/site.json`):

```json
{
  "_comment": "Rövid leírás, privát adat nélkül.",
  "id": "abc",
  "tag": "ABC",
  "brand": "ABC ENERGY",
  "since": 2027,
  "name": "ABC lakás",
  "smartlife_home": "az otthon neve az appban",
  "timezone": "Europe/Budapest",
  "location": {"lat": 47.50, "lon": 19.05, "label": "Budapest, kerület"},
  "map_url": "https://<felhasználó>.github.io/<repó>/abc/",
  "plan_north_deg": 0,
  "devices_config": "sites/abc/devices.json",
  "data_dir": "data/abc",
  "advisor": {"name": "", "figure": "", "place": ""},
  "comfort": {"heat_day_c": 22, "heat_night_c": 20},
  "presence": {"sources": ["calendar"]},
  "heating": {"base": "", "ac_heating": false},
  "tariff": {},
  "circuits": [],
  "thermometers": []
}
```

Egy eszközsor a `devices.json`-ban:

```json
{"pink": "1", "role": "thermo", "room": "nappali", "label": "Hőmérő, nappali",
 "match": ["hőmérő - nappali"], "exact": "ABC - Hőmérő - Nappali",
 "pos": [0, 0], "height_m": 1.2, "battery": {"type": "AAA", "count": 2}}
```

Szerepkörök: `thermo` (hőmérő), `contact` (nyitásérzékelő), `breaker` (mérős kismegszakító),
`plug` (okos konnektor), `switch3` (többfokozatú kapcsoló), `ac_ir` (IR-klíma), `pir`
(mozgásérzékelő), `ir_hub` (IR-vezérlő), `gateway`. USB-tápos eszköznél `"powered": true`, Zigbee aleszköznél
`"sub": true`.
