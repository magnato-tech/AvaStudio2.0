# Ava Studio – Produktdokument

**Versjon:** 0.2  
**Dato:** 23. november 2026  
**Status:** Produktvisjon og prioritert utviklingsspesifikasjon – ikke ferdig implementert  
**Grunnlag:** Ava Studio v0.1 og GAIS-dokumentet «Produktdokument (PRD) — AvaChess Karakterlab»  
**Første utviklingsmiljø:** Google Antigravity (kan prototypetestes i Google AI Studio)

> **Kjerneprinsipp:** KI foreslår. Mennesket kvalitetssikrer. Animasjonsmotoren interpolerer.

## 1. Visjon og produktavgrensning

**Ava Studio er et selvstendig CMS og produksjonsmiljø for levende, illustrerte digitale karakterer.** Målet er å skape karakterer med høy visuell kvalitet, troverdig mimikk, kroppsspråk, oppmerksomhet, personlighet og et følelsesuttrykk som varierer naturlig over tid – også når karakteren er stille.

Det første bruksområdet er en levende sjakkvenn i AvaChess, men produktet **skal ikke være avhengig av AvaChess**, sjakklogikk, Firestore, en bestemt chatbot eller et bestemt KI-API. En senere integrasjon kan gjøres ved å bruke en lettvektsavspiller og eksporterte karakterpakker. Eksterne bruksområder inkluderer chatboter, undervisning, språkinnlæring, digitale assistenter, interaktive fortellinger og spill.

**Arkitekturens hovedidé:** Vi utvikler et produksjonsverktøy for karakteren, en gjenbrukbar animasjonsmotor og en separat avspiller. Vi lager ikke en ny sjakkapplikasjon.

### 1.1 Tre produktdeler

| Del | Ansvar | Leveranseform på sikt |
|---|---|---|
| **Ava Studio** | Import, karakterbygger, nøkkelform-editor, rigging, positurer, følelser, animasjoner, tester, versjoner og publisering | Selvstendig nettbasert studio/CMS |
| **Ava Engine** | Interpolasjon, teksturlag, masker, mikromimikk, makroklipp, tidsstyring, følelses- og oppmerksomhetssignaler | Gjenbrukbar kjøremotor |
| **Ava Player** | Viser og styrer publiserte karakterer med et lite, generelt API | Integrerbar komponent for andre produkter |

Dette er logiske deler – ikke et krav om tre separate apper i første MVP.

## 2. Begreper og grunnleggende animasjonsprinsipper

### 2.1 Grunnposisjon

En **grunnposisjon** defineres av kroppsholdning, hodeorientering, skuldrenes stilling og armenes/hendenes plassering. Den **defineres ikke av følelser**. Samme grunnposisjon kan uttrykke entusiasme, venting, kjedsomhet, undring, oppgitthet og konsentrasjon.

Hver grunnposisjon har (a) ett kvalitetssikret referansebilde, (b) en referansemimikk som gjerne er relativt nøytral, (c) anatomiske landemerker, maskelag, rigg og (d) definert inn- og utgangstilstand for fremtidige makrooverganger.

**Første to grunnposisjoner:**

- **A – Kontakt:** Oppreist, parallelle skuldre, hodet vendt rett frem og blikket mot brukeren. Ingen hånd mot ansiktet. Dette er første animasjonstest og enkleste ansikt å kalibrere.
- **B – Brettfokus:** Lett fremoverbøyd, hodet og blikket mot brettet. Denne bygges og kalibreres etter A.

Tredje posisjon, for eksempel hodet i begge hendene eller blikk ut i luften, er en senere utvidelse. De opprinnelige ni illustrasjonene er et **referansebibliotek**, ikke ni posisjoner som skal implementeres nå. Ett av de ni bildene kan uttrykke en følelse snarere enn å være en egen grunnposisjon.

### 2.2 Mikroanimasjon

Små, kontinuerlige endringer **innenfor** én grunnposisjon: øyelokk, øyebevegelser, bryn, panne, lepper, munnviker, kinn, små asymmetrier og i senere faser subtile hode-/skulderbevegelser uten vesentlig positurskifte. Kroppens silhuett og hender skal forbli troverdige og stabile.

### 2.3 Makroanimasjon

Større endringer i hode- eller kroppsholdning: se fra spilleren ned på brettet, rette seg opp, støtte hodet i én eller to hender, se bort og lignende. Kan bruke forhåndsprodusert KI-video/bildesekvens, skjelettanimasjon eller mesh der dette fungerer best. Ingen ny KI-generering er nødvendig i sanntid ved avspilling.

### 2.4 Prinsipp for overlevering

Mikromimikk i A → kalibrert referanseuttrykk A → godkjent overgangsklipp A→B → kalibrert referanseuttrykk B → mikromimikk i B. Indre humør og oppmerksomhet kan videreføres selv om den visuelle mimikken midlertidig går gjennom referanseformen.

## 3. Den kunstneriske riggen: godkjent start og mål før matematikk

**Vi definerer først hvordan uttrykket skal se ut.** KI og kode skal ikke gjette anatomien ved å flytte et tilfeldig antall mesh-punkter.

For hver justerbar ansiktsregion opprettes kunstnerisk godkjente **nøkkelformer**: startform, målform og valgfrie mellomformer. Tilsvarende kontrollpunkter i formene representerer de samme anatomiske detaljene. Mellomliggende geometri interpoleres, for eksempel med

`P(t) = (1 - t) · P_start + t · P_mål`, der `0 ≤ t ≤ 1`.

Dette beskriver punktenes geometriske bane. En tidskurve kan endre hastigheten gjennom overgangen uten å endre målpunktene. Ved store endringer kan mellomformer, annen segmentering eller en annen animasjonsmetode være nødvendig.

**Krav:**

1. Ved 0 % og 100 % skal de godkjente referanseformene gjengis korrekt, uten uønsket ekstra deformasjon.
2. Start-/målpunkter og trekanttopologi må være korresponderende der det kreves av interpolasjonen.
3. Ikke lås antallet kontrollpunkter til fem, sju, elleve eller 160; presisjonen bestemmer tettheten. Punkter og kurver redigeres manuelt.
4. Teksturene skal beholde høy oppløsning og opprinnelige fregner, øyeglans, hudlys, hårdetaljer, vipper og klær. Vi skal ikke lime flate vektorøyne eller geometriske munnformer oppå illustrasjonen.
5. Bruk perspektivtilpassede, kunstnerisk godkjente supplerende teksturer ved **disokklusjon** – områder som ikke finnes i kildebildet, som lukket øyelokk eller innsiden av en munn.
6. Toveis mesh-innretting av teksturer til samme mellomgeometri kan brukes, men er **ikke en garanti** mot ghosting; masker, dybderekkefølge og lys må også kontrolleres.

### 3.1 Øyet som første kvalitetsport

- Iris/pupill skal ha naturlig form og kunne bevege seg **under** øyelokket, ikke strekkes sammen med det.
- En og bare én tydelig øvre vippekant skal være synlig i hvert mellomstadium; ingen doble vipper eller gjennomsiktig øyelokkhud.
- Øyelokkets startbue og sluttkurve defineres av visuelle referanser; maskeringen følger samme aktive kurve.
- Øyekrok, nedre øyelokk og hudfolder skal bevare anatomisk sammenheng.
- Et bilde som ser bra ut ved 0 %, 50 % og 100 % er ikke nok; også 25 %, 75 % og alle kontinuerlige mellomstadier kontrolleres.
- Det må være mulig å justere lokale mellomformer dersom lineær interpolasjon gir unaturlig krumning eller synlige skjøter.

## 4. Facial Expression Engine og MediaPipe-inspirert kontroll

Vi benytter en **standardisert, utvidbar parametermodell**, inspirert av Googles Face Landmarker/blendshape-navn. Vi implementerer ikke alle 52 parametere i første versjon. Vi implementerer kun dem som er nødvendig for en overbevisende første animasjon.

| Område | Eksempelparametere | Hensikt |
|---|---|---|
| Øyelokk | `eyeBlinkLeft/Right`, `eyeSquintLeft/Right`, `eyeWideLeft/Right` | Blunk, tungt øyelokk, åpent blikk |
| Blikk | `eyeLookInLeft/Right`, `eyeLookOutLeft/Right`, `eyeLookUpLeft/Right`, `eyeLookDownLeft/Right` | Oppmerksomhet og blikkretning |
| Bryn | `browDownLeft/Right`, `browInnerUp`, `browOuterUpLeft/Right` | Konsentrasjon, overraskelse, undring |
| Munn | `mouthSmileLeft/Right`, `mouthFrownLeft/Right`, `mouthPressLeft/Right` | Glede, skuffelse, usikkerhet |
| Kinn/kjeve | `cheekSquintLeft/Right`, `jawOpen` | Naturlige smil og munnbevegelser |

**Retargeting-lag:** Inndata i MediaPipe-format oversettes til den konkrete karakterens kalibrerte nøkkelformer og bevegelsesgrenser. Samme tallverdi er ikke nødvendigvis samme synlige deformasjon på et menneske, den rødhårede jenta og en drage. Et MediaPipe-opptak kan derfor **ikke antas å gi korrekt animasjon ved direkte gjennomkobling**, selv om datanavnene samsvarer.

**Posespesifikt nullpunkt:** Et originalbilde kan allerede være smilende eller konsentrert. Verdien 0 i en ekstern parameter må ikke ukritisk tolkes som et nøytralt bilde. Riggen kalibrerer både muligheten til å forsterke og redusere uttrykket fra det faktiske referansebildet.

**Følelseslag:** En følelse er en sammensetning av flere anatomiske parametere over tid; f.eks. interesse → rolig venting → mild kjedsomhet i posisjon A. Separate kanaler for blunk, blikk og mimikk får egne tidsforløp, med naturlige hvileperioder. Unngå konstant mekanisk sinus-/støybevegelse eller tilfeldig «pupillvibrasjon». Blikk skal etter hvert styres av faktiske oppmerksomhetsmål, ikke bare tilfeldige sakkader.

## 5. Ava Studio – karakterbyggeren og produksjons-CMS-et

Dette er **karakterbyggeren for å PRODUSERE animerte karakterer**, ikke barnets kosmetiske figurbygger i AvaChess. Begge er egne produktområder. Karakterbyggeren skal på sikt kunne brukes til å publisere nye levende figurer uten endringer i animasjonsmotorens kildekode.

### 5.1 Prinsipp: én karakter, mange gjenbrukbare ressurser

Hver karakter består av en identitet og en versjonert samling av originalillustrasjoner, grunnposisjoner, anatomiske rigger, nøkkelformer, supplerende teksturer, mimikkprofiler, makroklipp, lydeffekter (senere), personlighet og atferdsregler (senere). Visualisering, karakterdefinisjon og tidslinje skal være **data**, ikke hardkodede særtilfeller for én jente.

### 5.2 Redigeringsflyt i karakterbyggeren

1. **Opprett karakter** – navn/ID, visuell profil, import av høyoppløste originalbilder; definer eierskap og ressursversjon.
2. **Opprett grunnposisjon** – velg et kvalitetssikret bilde og definer hode, skuldre, hender, kamerautsitt, referansemimikk og koordinatsystem.
3. **Kalibrer anatomi** – kontrollerpunkter, beskyttede soner, masker og mesh per ansiktsregion. KI kan foreslå posisjoner; mennesket kan overstyre alt.
4. **Bygg nøkkelformer** – definer kvalitetsgodkjent start, mål og eventuelle mellomformer. Inspiser original, mål og deformert resultat side om side.
5. **Definer mikromimikk** – koble de relevante ansiktsparameterne til kalibrerte nøkkelformer og korrigerende teksturer; angi anatomiske grenser.
6. **Definer følelser** – sett sammen parametere til navngitte uttrykk og tidsforløp med uavhengig timing og pauser.
7. **Definer makrooverganger** – legg inn kvalitetssikrede klipp mellom godkjente grunnposisjoner, med eksakte start-/sluttbilder, retning og kompatibilitetskontroll.
8. **Test og publiser** – simulér signaler, sammenlign med original, eksporter versjonert karakterpakke for Ava Player.

Ikke alle trinn skal implementeres nå. Dette er **produksjonsmodellen vi bygger mot**.

### 5.3 ArtMesh-/nøkkelform-editor – første konkrete verktøy

- Samme visning med original, forstørret startform, forstørret målform og interpolert resultat.
- Zoom, panorering, redigerbare punkter/splinekurver og maskekanter; mulighet for å legge til, fjerne, låse og flytte punkter.
- Et anatomisk punkt har entydig identitet på tvers av nøkkelformer; ugyldige mesh/trekantinversjoner varsles.
- Interpoleringsslider 0–100 % og raske kontrollbilder 0/25/50/75/100 %, oppdateres samtidig.
- Sammenlign visuelt med godkjent referanse; vis trådnett, anatomiske soner, maskering og feilsøkingslag etter behov.
- Rediger mellomform når start→mål ikke er tilstrekkelig.
- Støtte for venstre og høyre øye uavhengig; speiling er et hjelpemiddel, ikke et påbud ved asymmetri.
- Angre/gjør om, nullstilling, navngitte versjoner, lagre/åpne, import/eksport av kalibreringsdata.
- Endringer i én region skal ikke utilsiktet flytte beskyttede områder som hårkant eller fingre.
- Editorens **datamodell skal være generell**, men GUI og testing begrenses til **øvre øyelokk i posisjon A** først.

### 5.4 Planlagte CMS-moduler – senere

| Modul | Formål |
|---|---|
| Karakterbibliotek | Bilder, metainformasjon, versjoner og ressurser |
| Grunnposisjoner | Godkjente referansebilder, positur-ID og kalibrering |
| Nøkkelform-/ArtMesh-editor | Kontrollpunkter, masker, korrespondanse, nøkkelformer |
| Mimikk- og følelseseditor | Individuelle parametere, uttrykksprofiler, naturlige tidsforløp |
| Sekvenseditor | Spor for positur, mimikk, lyd/tale, mikro- og makrobevegelse |
| Makroanimasjonsbibliotek | Retningsbestemte klipp og overgangsgraf |
| Personlighet og atferd | Temperament, emosjonstilstand, oppmerksomhet og reaksjonsregler |
| Testsenter | Hendelser, feilsøkingsvisning, mobiltest, sekvenskontroll |
| Publisering | Eksporter komplette, validerte karakterpakker |

**Fra GAIS-dokumentet beholdes** ideene om fem faner, posering, seks tidslinjespor, sjakkhendelsessimulator, visemer og JSON-eksport som **videre muligheter**, ikke som krav i første MVP. Tale og leppesynkronisering er eksplisitt utsatt.

## 6. Makroanimasjon – to positurer før ni

Første tekniske makrotest er en toveis kobling mellom **A (kontakt)** og **B (brettfokus)**:

`A ⇄ B` – to forskjellige retningsbestemte klipp. Begge bruker kvalitetssikrede, ensartede start- og sluttbilder, samme utsnitt, skala, perspektiv og belysning.

Etter at mikroanimasjonen i A er godkjent, prøves A→B og B→A; mikromimikk i B kalibreres som neste integrasjon. Ved senere utvidelse kan et *motion graph* rute via mellomposisjoner. Et sammenhengende toveis nettverk med `n` positurer og `n−1` forbindelser trenger `2(n−1)` retningsbestemte klipp, f.eks. fire for tre positurer i linje og 16 for ni positurer i et tre. Det kreves 72 klipp hvis ni positurer skal ha direkte overgang til samtlige andre.

Ikke all makrobevegelse må være forhåndsgenerert video; skjelett/mesh kan vurderes der det gir bedre kontroll. Det er en **prøvd hypotese**, ikke et ferdig produktløfte, at KI-genererte klipp kan sys sømløst sammen med ArtMesh.

## 7. Universell atferdsmodell for spill og chatboter

**Ava Engine skal ikke vite hva sjakk er.** Eksterne applikasjoner sender generelle intensjoner og signaler; motoren mapper dem til karakterens tilgjengelige uttrykk, blikkmål og grunnposisjoner.

Eksempler: `attention` (mot bruker, oppgave eller punkt), `emotion` (navn + intensitet), `activity` (lytter, tenker, venter, snakker), `pose` (ønsket grunnposisjon), `event` (positiv/negativ overraskelse). Det eksterne systemet, ikke animasjonsmotoren, bestemmer den domenespesifikke betydningen.

Illustrativ, **ikke bindende** API-skisse:

```js
player.send({ type: 'attention', target: 'user' });
player.send({ type: 'activity', state: 'waiting' });
player.send({ type: 'emotion', name: 'curiosity', intensity: 0.45 });
```

En chatbot kan styre mimikk i vente-, lytte-, tenke- og talefaser. AvaChess kan sende sjakkhendelser via en adapter. **En karakter som viser en følelse, trenger ikke å ha menneskelige følelser eller bevissthet.**

## 8. Teknisk plattform, lagring og kvalitet

Første prototypemiljø kan være **React + TypeScript + Canvas** med lokal fil-/prosjektlagring og JSON-baserte rigg-/nøkkelformdefinisjoner. Teknisk renderer (Canvas 2D, WebGL e.l.) velges etter dokumentert bildekvalitet, maskeringskontroll og ytelse – ikke låst av GAIS-prototypens første valg. Delaunay-triangulering og fast punktantall er implementasjonsmuligheter, ikke produktkrav.

**Kvalitetsporter:**

- Originalillustrasjonens perspektiv, farger, lys, hud-/hårtekstur og identitet bevares.
- Ingen pålimte geometriske øyne, doble vippekanter, skjæringsfeil, gjennomsiktige øyelokk, revne trekantsømmer eller utilsiktet irisforvrengning.
- Original og mål er visuelt godkjent før mellomformer konstrueres.
- Ulike parameterbevegelser samordnes uten mekanisk konstant drift.
- Lagret kalibrering kan lukkes og åpnes igjen med likt visuelt resultat; import/eksport skal kunne valideres.
- Versjonering og mulighet til å reversere skadelige redigeringer.
- Ytelsen må prøves på relevante mobil- og PC-enheter med målinger av fps, lastetid og minne; **60 fps er et ønskelig mål, ikke et påstått oppnådd resultat**.
- Runtime skal kunne avspille forhåndsproduserte ressurser uten løpende nett-/KI-kall.
- Ingen integrasjon med sjakk, tale, faktiske personopplysninger eller skytjenester kreves i MVP.

## 9. MVP og milepæler (bindende prioritering)

| Prioritet | Leveranse | Godkjenningskriterium |
|---|---|---|
| **MVP 0 – Referanse og editor** | Importer frontal pose A, definer åpen og tung/halvlukket øyelokkform; manuell editor og masker | 0/25/50/75/100 % ser naturlig ut; ingen dobbel vippekant eller revne mesh |
| **MVP 1 – Mikromimikk i A** | Øyelokk, bryn, blikk, munnviker og enkel følelsesbane | Åpent/engasjert → ventende → mild kjedsomhet, **samme hodestilling, skuldre og armer** |
| **MVP 2 – Makro A⇄B** | Godkjente A→B og B→A, toveis klipp og avspiller | Uten synlige hopp ved start/slutt, stabil visuell identitet |
| **MVP 3 – Mikromimikk i B og kombinasjon** | Posespesifikk kalibrering i B + overlevering til/fra klipp | Samme motor kan spille både A og B med hver sin rigg |
| **Senere** | Følelseseditor, personlighet, sekvenser, nye positurer/karakterer, talefunksjon og ekstern Player/API | Prioriteres først når hovedhypotesene er bevist |

### Det første testforløpet

**Posisjon A, ingen arm- eller hodebevegelse:** Ava møter brukeren med et levende, åpent blikk; etter noen sekunder blir mimikken roligere; ved fortsatt venting får hun mild kjedsomhet gjennom øyelokk, bryn, munn og blikk. Ingen hånd mot kinnet – dette ville vært en makrobevegelse. Sekvensen skal kunne stoppes, skrubbes og gjentas med identisk resultat når vi feilsøker. Naturlig variasjon kan aktiveres når den deterministiske grunntesten er godkjent.

## 10. Status, risiko og arbeid i nytt utviklingsmiljø

GAIS-forsøkene har vist at ArtMesh kan gi lovende små ansiktsendringer, men at særlig øyelokk kan få deformerte vipper, doble kanter og feil ved 75–100 %. Dette er **ikke en ferdig validert motor**. De tidligere skissene inneholder også funksjoner som ennå ikke er bevist: komplett retargeting, 60 fps på mobil, perfekt teksturmorf og sømløs KI-makroanimasjon.

I Google Antigravity starter vi med **et nytt, selvstendig Ava Studio-prosjekt** basert på dette dokumentet. Gammelt GAIS-materiale brukes som visuell og teknisk referanse, ikke som et krav om å videreføre all tidligere kode. Lag små, testbare milepæler. Bevar fungerende kode og kalibrering med versjonskontroll. En feil i et øyelokk må kunne rettes uten at resten av produktet bygges om.

**Ikke implementer hele PRD-en på én gang. Først ett perfekt kontrollert øyelokk i en frontal grunnposisjon; deretter en hel levende mimikk.**

---

## Vedlegg A – Sammenstilling av GAIS-dokumentet og våre beslutninger

| GAIS-innhold | Beslutning i Ava Studio v0.2 |
|---|---|
| «AvaChess Karakterlab» | Beholdes som kilde/prototype; produktet heter **Ava Studio**, uavhengig av sjakk |
| 3 følelser i samme positur | **Beholdes** som første demonstrasjon |
| Nøkkelforminspektør og 5 mellombilder | **Beholdes og styrkes** med manuell redigering og validering |
| Toveis ArtMesh og iris-masker | **Beholdes som testet metode**, ikke som garanti for perfekte bilder |
| «Konsentrasjon»-lab med hender ved tinningene | **Utsettes**; posisjon A først, B deretter |
| 3 oppmerksomhetsretninger | **Langsiktig visjon**, ikke første MVP; start med to positurer |
| Poseringsverktøy | **Integreres konseptuelt** i karakterbyggeren |
| Sekvenseditor med seks spor | **Utsettes**, men datamodellen tar høyde for den |
| Tale, visemer, lydeffekter | **Utsettes** |
| Sjakkhendelser og personlighetsmotor | Flyttes til generell hendelses-/atferdsmodell med sjakk som senere adapter |
| Lokal lagring / JSON-eksport | **Beholdes**, men med versjonering og validert reimport |
| 60 fps Canvas 2D | Beholdes som **ytelsesmål/hypotese**, ikke teknisk forhåndsgaranti |
| Separat karakterbygger | **Produksjons-CMS**, ikke AvaChess-spillerens kosmetiske karakterbygger |
