# Adatgyűjtő: mi fut, mikor, és hogyan ellenőrizd

## Mi fut mikor

| Workflow | Mikor | Mit csinál |
|---|---|---|
| **Eszközfelderítés** (`discover.yml`) | kézzel, és minden hónap 1-jén 04:17 UTC | Tuya eszközlista, párosítás a pink számokhoz, titkosított pillanatkép a repóba, a Supabase `devices` tábla frissítése (eszközazonosító + a státuszkódok skálája) |
| **Adatgyűjtés** (`collect.yml`) | 10 percenként (és kézzel) | Tuya állapotok a Supabase-be: `device_status` (állapot-idősor), `energy_daily` (napi kWh körönként); óránként egyszer az időjárás (`weather_hourly`) és a foglaltság az Airbnb naptárból (`bookings`); minden körben a riasztások kiértékelése és push-értesítés, naponta egyszer (alapból 20:00) e-mail összefoglaló |

A GitHub cron-ütemezése nem megbízható (2026.11.08-án órákig egyszer sem indult el). Ezért egy
futás kb. 1 órán át 10 percenként gyűjt (6 kör), a végén pedig maga indítja a következő futást;
a cron csak tartalék, ha a lánc megszakadna. Egyszerre csak egy futás megy. Ha a térkép régi
adatot mutat: Actions > Adatgyűjtés > Run workflow, ez újraindítja a láncot.

## Mit ír az adatgyűjtő

- **`device_status`:** új sor csak akkor, ha az eszköz állapota érdemben változott (pl. nyílt egy ablak, kapcsolt a kályha, 25 W-nál többet változott egy kör teljesítménye, offline lett egy eszköz), vagy ha a legutóbbi sor 60 percnél régebbi (óránkénti életjel). A feszültség, áram és a fogyasztásmérő-számláló apró változása nem ok új sorra. Így az adatbázis évente kb. 100-150 MB-tal nő, bőven az ingyenes 500 MB alatt.
- **Ajtók, ablakok a Tuya-naplóból:** a 10 perces pillanatkép egy rövid be- vagy kilépést nem lát
  (a próba szerint a bejárati ajtó 15 nyitásából 0-t). Ezért a 6 nyitásérzékelőnél az adatgyűjtő a
  Tuya eseménynaplóját is olvassa (`/v1.0/devices/{id}/logs`), és minden nyitást és csukást a
  pontos időpontjával `device_status` sorként ír be (`status._src = "log"`, `_upd` = az esemény
  ideje). Mikor kérdez: egy futás első körében mind a 6 érzékelőt, utána csak azt, amelyik a Tuya
  eszközlistája szerint jelentett az előző kör óta. Az első alkalommal az elmúlt 7 napot tölti
  vissza (a Tuya ingyenes naplója kb. ennyit őriz), utána mindig az utolsó beírt naplósortól
  folytatja, így nincs duplikálás. A Summary-ban csak darabszám: "Ajtó/ablak esemény a
  Tuya-naplóból", "Napló-lekérés", "Napló-hiba". Ha a Tuya túl sűrűnek találja a lekérdezést, az
  adott kör kihagyja a többit, a pillanatkép ettől még beíródik.
- **Előzmények a Tuya-naplóból (kismegszakítók, hőmérők; `007_history.sql`):** futásonként egyszer
  (és amíg a lemaradás tart, körönként) a 4 kismegszakító és a 4 hőmérő naplója a `tuya_log` táblába
  (fogyasztás-növekmény `add_ele`, teljesítmény, hőmérséklet, páratartalom), abból órás összesítő a
  `metrics_hourly`-be (kWh, csúcsteljesítmény, hőmérséklet átlag/min/max, pára), és napi energia az
  `energy_daily`-be (`source = 'log'`). **Az `add_ele` jelentésenkénti növekmény, nem halmozott
  számláló:** a napi kWh ezek összege (a Smart Life app is így számol). Az első alkalommal az elmúlt
  7 napot tölti vissza budapesti éjféltől; eszközönként alkalmazkodó időablakkal halad (sűrű körnél
  felez, ritkánál dupláz), így nincs rés. Megőrzés: a nyers sorok (`tuya_log`, `device_status`
  pillanatképek) 400 napig maradnak (2027.01.02. óta, előtte 90), az ajtó/ablak események és az órás/napi összesítő örökre.
  Ha a migráció még nincs lefuttatva, ez a lépés kimarad, a Summary jelzi.
- **App-előzmény (`energy_app_history`):** a Smart Life app Electricity füléről kiolvasott múltbeli
  napi/havi/éves értékek. Mérési adat: a betöltő SQL-t a tulaj futtatja az SQL Editorban, a publikus
  repóba nem kerül.
- **`weather_hourly`:** óránként egyszer (ha a legutóbbi lekérés 55 percnél régebbi) az Open-Meteo
  órás adatai a IX. kerületre (kerületi pontossággal): hőmérséklet, hőérzet, páratartalom, harmatpont,
  csapadék, felhőzet, szél, széllökés, napsugárzás (W/m²), időjáráskód. Egy lekérés az elmúlt 2 nap
  és a következő kb. 1 nap óráit hozza: az eltelt órák mért (modell-elemzés) értékként, a többi
  előrejelzésként (`is_forecast`) kerül be, és a következő órák lekérései felülírják. Évente kb.
  9 000 sor, néhány MB. Ha az Open-Meteo épp nem válaszol, a következő futás pótolja; a Tuya részt
  nem befolyásolja. Napi összesítés: `weather_daily` nézet (átlag/min/max, fűtési és hűtési
  hőfokhíd az Eurostat szerint, napsugárzás kWh/m², csapadék), és `energy_weather_daily` nézet
  (ugyanez a négy kör napi kWh-jával egy sorban; az energia oszlopokat csak az owner látja).
  Táblát a `supabase/migrations/003_weather.sql` hozza létre; amíg nincs lefuttatva, az
  adatgyűjtő ezt kihagyja és a Summary-ba kiírja.
- **`bookings`:** óránként egyszer (ha a legutóbbi letöltés 55 percnél régebbi) az Airbnb
  naptárexportja (`AIRBNB_ICAL_URL`, GitHub Secret; ha van, a `BOOKING_ICAL_URL` is). Csak a
  [-30 nap, +400 nap] ablakba eső események kerülnek be, eseményenként egy sor: forrás, fajta
  (`reservation` = "Reserved", `blocked` = "Airbnb (Not available)", vagyis foglalt vagy lezárt),
  érkezés és távozás napja. Az azonosító a forrás és az iCal UID sha256 hash-e; a leírás (foglalási
  link, telefonszám vége), a vendégnév és a nyers UID **soha** nem kerül tárolásra. Ami a mostani
  letöltésben már nincs benne és a távozása még nem múlt el (lemondás), az törlődik; ha a letöltés
  hibára fut, semmi nem törlődik. A publikus Summary-ba csak darabszám kerül ("Foglalások: 3
  foglalás, 2 lezárt időszak frissítve, 1 lemondott vagy megszűnt törölve"), dátum, link, név soha.
  Ha nincs beállítva a secret: "Foglalások: nincs beállítva AIRBNB_ICAL_URL." Táblát a
  `supabase/migrations/004_bookings.sql` hozza létre; amíg nincs lefuttatva, ez a lépés kimarad.
  A Tuya részt nem befolyásolja (akkor is lefut, ha a Tuya hibára fut). Beállítás: `docs/terkep.md`,
  "A naptár bekötése".
- **Beragadt teljesítmény javítása:** egyes mérős kismegszakítók a felhőbe nem jelentik, amikor a
  teljesítmény visszaesik (pl. a bojler termosztátja lekapcsol): a felhő a régi 1,8 kW-ot mutatja, az
  app 0 W-ot. Ha a jelentett érték két egymást követő körben változatlan, és a fogyasztásszámláló az
  elmúlt kb. 10 percben ennél sokkal kevesebbet nőtt, az adatgyűjtő a számlálóból számolt átlagot írja
  be (`_avgw`, a nyers érték `_cur_power_raw`, jelölés `_power_from: counter`). A Summary-ban: "Felhőben
  ragadt teljesítmény javítva a számlálóból".
- **Riasztások** (`f27/alerts.py`, `alert_settings`, `alert_state`, `alert_log`): minden körben, a
  Tuya rész után (attól függetlenül, akkor is, ha a Tuya hibára fut) a friss `device_latest`-ből
  kiértékeli a térkép Riasztások panelján beállított szabályokat (hőmérő-sávok, nyitott ablak
  fűtés/klíma közben, klíma nagy teljesítményen nyitott ablakkal). Ha egy feltétel legalább a
  beállított ideig fennáll, push megy (ntfy, `NTFY_TOPIC`; ha be van kapcsolva, WhatsApp is),
  riasztásonként legfeljebb óránként (csendes időszak nincs). A
  Summary-ban csak darabszám: "Riasztások: 2 aktív, 1 értesítés elküldve, 0 hiba".
- **Napi e-mail összefoglaló** (`f27/digest.py`): naponta legfeljebb egy levél a beállított
  időpontban (alapból 20:00, budapesti idő; ha az a kör kimarad, a következő pótolja éjfélig): a nap
  riasztásai, teendők, holnapi érkezés/távozás, mai fogyasztás körönként. Secretek: `SMTP_HOST`,
  `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `ALERT_EMAIL_TO`. Summary: "Napi összefoglaló: elküldve"
  / "nem kellett" / "hiba (...)". Táblát a `supabase/migrations/006_alerts.sql` hozza létre;
  amíg nincs lefuttatva, mindkét lépés kimarad. Beállítás: [`docs/riasztasok.md`](riasztasok.md).
- **`energy_daily` (régi számlálós ág):** csak halmozott számlálót (`total_forward_energy`) jelentő kismegszakítónál; a mieink `add_ele`-t jelentenek, náluk a fenti napló-ág írja. A négy okos kismegszakító (X5 kályha, X7 bojler, X8 főzőlap, X9 klíma) napi kWh-ja, budapesti idő szerinti napokra bontva, a kismegszakító saját fogyasztásszámlálójából. Az első megfigyelés napján 0-ról indul.

## Tuya API-kvóta

Egy futás szokásosan **2 Tuya API-hívás** (token + eszközlista, ami az állapotot és az online jelzőt is hozza). Napi 144 futással ez kb. **290 hívás/nap, kb. 8 700/hónap**. Ha egy párosított eszköz hiányzik a listából, +1 hívás jön. Az ajtó- és ablaknapló óránként legfeljebb 6 hívás (a futás első köre), utána csak tényleges jelentéskor 1-1: kb. **+3 000-5 000 hívás/hónap**. A kismegszakítók és hőmérők naplója futásonként kb. 8 hívás: kb. **+6 000 hívás/hónap** (az első, 7 napos visszatöltés néhány száz hívás, több körre elosztva).

A havi keret a Tuya konzolban látszik: **platform.tuya.com > Cloud > Cloud Services > IoT Core**. Ha a próbaidő lejár, az adatgyűjtő piros lesz („subscription expired” jellegű hibával): ilyenkor ugyanott **Extend Trial Period**.

## Ellenőrzés

**GitHubon:** Actions > **Adatgyűjtés** > a legutóbbi futás > **Summary**. Egy táblázat mutatja: hány eszköz volt, hány új állapotsor íródott, hány napi energiasor frissült, hány Tuya-hívás ment el. Név, azonosító, mérési érték nincs benne (a log publikus).

**Supabase-ben:** bal oldalt **Table Editor**:
- `device_status`: a legújabb sorok alul (vagy rendezd a `ts` oszlop szerint csökkenőre).
- `energy_daily`: soronként egy nap és egy kör kWh-ja.
- `devices`: a 17 párosított eszköz; a `meta` oszlopban a skálák.

**A térképen:** belépés után az értékek élőben jelennek meg, a DEMO jelzés eltűnik.

## Szüneteltetés

Actions > **Adatgyűjtés** > jobb fent **„...”** > **Disable workflow**. Visszakapcsolás ugyanott: **Enable workflow**.

## Életben tartás

- **GitHub:** publikus repóban 60 nap tevékenység nélkül a GitHub leállítja az ütemezett workflow-kat. A havi Eszközfelderítés commitol (titkosított pillanatkép), ez életben tartja a repót.
- **Supabase:** az ingyenes projekt egy hét tétlenség után elalszik; a 10 percenként író adatgyűjtő ezt megakadályozza.

## Feltételezések (az első valós futás igazolja)

- A kismegszakítók (`dlq`) teljesítménykódja `cur_power`, a fogyasztásszámláló `total_forward_energy` (kWh, általában 2 tizedes skála). Ha más kódot küldenek, a Summary „Fogyasztásszámláló nélküli kismegszakító” sora jelzi.
- Az `add_ele` kódot is kumulatív számlálónak vesszük; ha valamelyik kör csak ezt küldi és a napi kWh furcsa, szólj.
- Az IR klímától (11) nem jön állapot; az eszközlistában szerepel, de csak az online jelzője változhat.
- Az Airbnb exportjában a foglalás SUMMARY-ja "Reserved", a lezárt napoké "Airbnb (Not available)". Ha az Airbnb ezt megváltoztatja, az ismeretlen szöveg óvatosan "foglalt vagy lezárt" lesz (nem vész el, csak nem rózsaszín).

## Gyors adatgyűjtés a Supabase-ben (5 percenként, 2026.11.29)

A GitHub az ütemezett futást órákra is visszafogja (2026.11.29-én 9 órás szünetek voltak), ezért a gyors rész a Supabase-ben fut:
a `collect` Supabase-függvény (`supabase/functions/collect/index.ts`), amelyet a Supabase saját ütemezője (pg_cron) hív 5 percenként.

- **Mit csinál:** Tuya eszközlista (1 hívás körönként, a token a `edge_state` táblában marad, kb. 2 óránként egy tokenkérés) -> `device_status` (csak változáskor vagy óránként, ugyanaz a szabály, mint az `f27/collect.py`-ban); ha egy nyitás- vagy mozgásérzékelő jelentett, a Tuya-naplójából a pontos nyitás- és csukásidők; az F27-nél az élő „nyitott ablak fűtés közben” riasztás pushsal (ntfy), ugyanazzal az állapotgéppel (`alert_state`, `alert_log`). Életjel: `edge_state` „collect” sora.
- **Mit nem:** a kismegszakítók és hőmérők naplója, órás és napi összesítő, időjárás, foglalások, elemek, esti levél, robotok: ezek maradnak az Adatgyűjtés workflow-ban. Ha a függvény életjele 20 percnél frissebb, az Actions-os kör a nyitott ablakos szabályt kihagyja (nincs dupla push).
- **Telepítés / leállítás:** Actions > „Gyors adatgyűjtés telepítése (Supabase)”, cél: f27 vagy o2b, mód: telepit vagy leallit. A titkokat a GitHub Secretsből adja a függvénynek; a log csak darabszámot mutat.
- **Keret:** 5 percenként kb. 8 700 függvényhívás/hó (az ingyenes Supabase-keret 500 000), Tuya kb. 18 000-20 000 hívás/hó (eszközlista + körönként egy érzékelő naplója körbejárva + a változott érzékelők; nagyjából annyi, mint a régi 10 perces Actions-gyűjtőé volt).
- **Tesztek:** `COLLECT_TEST=1 deno test --allow-env tests/edge/`.

### Foglalási naptárak a Supabase-ben (2026.11.30)

A `collect` függvény az Airbnb (`AIRBNB_ICAL_URL`) és a Booking (`BOOKING_ICAL_URL`) naptárexportját is olvassa, **30 percenként** (`BOOKINGS_EVERY_MIN`, legalább 15): ennyi időnként olvassa az Airbnb is a Booking naptárát, így a két oldal nem lát szokatlan terhelést. Kímélet: forrásonként egy kérés, 20 mp időkorlát, ETag (változatlan naptárnál nincs letöltés), 429/403 válasznál 6 óra, szerverhibánál 1 óra szünet; üres naptár nem töröl jövőbeli foglalást. Az azonosító és a fajta bitre egyezik az `f27/bookings.py`-éval (teszt: `tests/edge/bookings_test.ts`), és mivel a `seen_at` friss, az Actions-os gyűjtő a naptárt ilyenkor nem kéri le újra (55 perces szabály). Állapot: `edge_state` „bookings_sync” sora.

## Mi meddig marad meg

| Adat | Meddig |
|---|---|
| Nyers Tuya-napló (`tuya_log`), nyers eszközállapot (`device_status`) | 400 nap (ajtó, ablak, mozgás eseményei örökre) |
| Kapcsolások, állapotváltozások (`state_changes`, éjjel készül) | örökre |
| Órás és napi kWh, időjárás, mérőállások, számlák, kályhanapló, termosztát | örökre |
| Az O2B ütemező futási naplója (`cron.job_run_details`) | 14 nap |

Számlák és mérőállások (csak a tulaj látja): `bills`, `bill_lines`, `meter_points`, összevetés: `bill_check`. Új számla:
`pdftotext -layout` > `tools/bills_parse.py` > `python -m f27.bills pack` > Actions > „Számlák és mérőállások betöltése”.
Új mérőfotó: `config/meter_readings.json` vagy `sites/o2b/meter_readings.json`, utána ugyanez a betöltés.
