# Brukerveiledning for Ava Studio 2.0

Denne veiledningen tar deg gjennom hele arbeidsflyten i **Ava Studio 2.0** — fra å sette opp en karakter og mappe ansiktselementer med høy presisjon, til å lage følelsesuttrykk, bygge animerte sekvenser, eksportere filmsnutter, publisere til **AvaChess** og feilsøke vanlige visuelle feil.

---

## Innhold

1. [Oversikt over arbeidsflatene](#1-oversikt-over-arbeidsflatene)
2. [Grunnposisjoner og karakteroppsett (`Poser`)](#2-grunnposisjoner-og-karakteroppsett-poser)
3. [Mappe delene i ansiktet (`ArtMesh-editor`)](#3-mappe-delene-i-ansiktet-artmesh-editor)
4. [Konfigurere parametere (`Mikromimikk`)](#4-konfigurere-parametere-mikromimikk)
5. [Lage nye uttrykk og følelser — og lagre dem som mål](#5-lage-nye-uttrykk-og-følelser--og-lagre-dem-som-mål)
6. [Sette opp en sekvens av uttrykk og overganger](#6-sette-opp-en-sekvens-av-uttrykk-og-overganger)
7. [Eksportere en animert filmsnutt](#7-eksportere-en-animert-filmsnutt)
8. [Eksportere og publisere en avatar til AvaChess](#8-eksportere-og-publisere-en-avatar-til-avachess)
9. [Feilsøking: Øyebryn, dobbel munn, forvridd ansikt m.m.](#9-feilsøking-øyebryn-dobbel-munn-forvridd-ansikt-mm)
10. [Gode vaner og huskeliste før publisering](#10-gode-vaner-og-huskeliste-før-publisering)

---

## 1. Oversikt over arbeidsflatene

I toppmenyen velger du først **Karakter** (f.eks. *Sofie*, *Lucas* eller **+ Ny karakter…**) og **Aktiv grunnposisjon** (f.eks. Pose A–F). Deretter jobber du deg fra venstre mot høyre gjennom de seks fanene:

| Fane | Hva du gjør her |
| :--- | :--- |
| **Poser** | Administrerer karakterens grunnposisjoner (A–F), laster opp illustrasjoner/målbilder og finjusterer grunnposisjonens hvileinnstillinger. |
| **ArtMesh-editor** | Mapper hvert ansiktselement (øyelokk, iris/blikk, øyebryn/Z-lag og munn) med start- og målposisjoner. |
| **Mikromimikk** | Styrer alle parametere i sanntid, oppretter og lagrer følelsesuttrykk med timing, og tester deterministiske forløp. |
| **Overganger** | Setter opp direkte overganger (myk fade, varighet, kurve og ev. mellomposisjoner) mellom to vilkårlige grunnposisjoner. |
| **Ava Player** | Simulerer hvordan karakteren oppfører seg live i **AvaChess** når sjakkhendelser utløses. |
| **Versjoner** | Lagrer lokale sjekkpunkter, synkroniserer mot Firestore, publiserer frosset versjon til AvaChess og eksporterer/importerer JSON-pakker. |

> **Lagring:** Alle endringer lagres automatisk lokalt i nettleseren (IndexedDB). Når Firestore er koblet til under **Versjoner**, synkroniseres arbeidsprosjektet også automatisk til skyen (grønn status **Firestore lagret** i toppmenyen).

---

## 2. Grunnposisjoner og karakteroppsett (`Poser`)

En karakter i Ava Studio 2.0 bygges opp av én eller flere **grunnposisjoner** (typisk Pose A–F) for ulike kroppsspråk og situasjoner — for eksempel kontaktblikk, tenker over brettet, ser opp/funderer, jubel, støtter hodet i hendene eller går mot tap.

### Opprette ny karakter eller ny grunnposisjon
1. Velg **+ Ny karakter…** i karaktervelgeren øverst til venstre for å starte en ny avatar, eller velg en eksisterende karakter.
2. Gå til fanen **Poser**.
3. Legg til en ny grunnposisjon, eller bruk **Dupliser grunnposisjon** hvis du vil arve oppsettet fra en eksisterende pose.
4. Gi grunnposisjonen et tydelig navn (f.eks. *Pose B — Tenker over brettet*).
5. Last opp grunnposisjonsbildet (**Grunnposisjon (0 %)**). Bruk kvadratisk format (f.eks. 600×600 eller 1024×1024) med ren, jevn innramming.

### Valgfrie målbilder (uttrykksbibliotek / disokklusjon)
Hvis du har laget separate målbilder (eller et 3×3-ark) for lukkede øyelokk, tungt lokk eller munnvarianter, kan du laste dem inn under målbildene i **Poser** og sammenligne dem med grunnposisjonen med sammenligningsspaken. Har du *kun* ett grunnposisjonsbilde per pose (slik Lucas bruker), genererer motoren automatisk øyelokkshud, hudrekonstruksjon bak bryn og prosedyrell munn-warp direkte fra grunnposisjonen.

---

## 3. Mappe delene i ansiktet (`ArtMesh-editor`)

Nøyaktig mapping i **ArtMesh-editor** er selve fundamentet i Ava Studio 2.0. **Hovedregelen er enkel:** Konturen skal omslutte **hele** elementet (øyelokk, iris, øyebryn eller munn), men **ikke én piksel mer** enn nødvendig — ellers dras hud, hår eller fingre med i bevegelsen.

### Slik fungerer verktøyene i ArtMesh-editor
- **Verktøy:**
  - **Punkt** — flytt enkeltpunkter presist.
  - **Region** — flytt eller juster hele området samlet.
  - **Panorer** — flytt utsnittet (bruk også zoom-knappene og **Fokus**).
  - **Speil** — speiler endringer mellom høyre og venstre side. *Tips: Slå AV **Speil** på poser der hodet er snudd i 3/4-vinkel eller har asymmetrisk uttrykk!*
- **Stadier:**
  - **Grunnposisjon (Start 0 %)** — nøyaktig hvordan elementet ligger i originalbildet.
  - **Midt 50 %** (der aktuelt) — mellomstadium hvis bevegelsen skal gå i bue.
  - **Mål 100 %** — ytterpunktet for bevegelsen (f.eks. helt lukket øyelokk eller hevet øyebryn).
- **Hjelpevisninger:**
  - **4-felts sammenligning** — viser 0 %, 33 %, 66 % og 100 % samtidig slik at du straks ser sprekker eller forvrengning.
  - **Mål-overlegg (Onion Skin)** — legger et halvgjennomsiktig målbilde oppå lerretet.
  - **Feilsøkingslag** (høyre panel) — slå på **Trådnett (ArtMesh)**, **Kontrollpunkter og baner**, **Elementkonturer (Z-lag)** og **Trekantinversjonsvarsel**.

---

### A. Øyelokk: Blunk og Tungt lokk
Velg **Øyelokk: Blunk** (og deretter **Tungt lokk**) i øverste verktøylinje. Velg **Venstre (bilde)**, **Høyre (bilde)** eller **Begge**.

1. **Start 0 % (åpent øye):**
   - Plasser **Ytre øyekrok** og **Indre øyekrok** eksakt i de to øyekrokene.
   - Plasser de tre øvre lokkpunktene (**Øvre lokk 1 / midt / 3**) langs øvre vippekant.
   - Plasser de tre nedre lokkpunktene langs nedre øyekant (rett på overgangen mellom hvitt øyeeple og hud).
   - Plasser de fem foldpunktene (**Fold 1–5**) i den naturlige øyelokkfolden over øyet (godt under øyebrynet).
2. **Mål 100 % (lukket blunk):**
   - Øvre lokkpunkter skal møte — og ligge ørlite under — nedre øyelokkskant langs hele bredden, inkludert inn mot krokene.
   - Bruk **Test overgang** eller tidslinjen nederst for å sjekke 25 %, 50 %, 75 % og 100 % blunk.
3. **Tungt lokk:**
   - Sett Mål 100 % omtrent halvveis ned over øyet for søvnig, skeptisk eller konsentrert blikk.
4. **Poser med lukkede øyne i hvile** (f.eks. jubel-pose):
   - Slike poser skal ha `closedAtRest: true` (i riggen) slik at motoren ikke tegner åpen iris/sklera over et allerede lukket øye.

---

### B. Iris / Blikk
Velg **Iris / Blikk** i verktøylinjen.

1. Plasser **iris-senter** eksakt i midten av pupillen/irisen for hvert øye.
2. Juster **Iris-radius** slik at sirkelen følger ytterkanten av den fargede irisen helt stramt — **ikke** ta med hvit sklera rundt kanten.
3. Sett **Maks blikkutslag X** og **Maks blikkutslag Y** til hvor langt irisen fysisk kan bevege seg innenfor øyeåpningen uten å forsvinne unaturlig langt ut i kroken.
4. Klikk gjennom hurtigknappene **Venstre**, **Senter**, **Høyre**, **Opp** og **Ned** (og test **Blikksveip X** nederst). Sjekk at irisen glir rent bak øyelokkene uten hvit glorie og uten å dra med seg øyevipper.

---

### C. Øyebryn & Z-lag (Elementer)
Velg **Øyebryn & Z-lag**. Her jobber du med separate lag som rendres i Z-rekkefølge (bak → foran).

1. **Forstå lagstrukturen for hvert øyebryn:**
   - **Bakgrunnslag (`Lokal hudrekonstruksjon`):** Et hudlag som ligger rett **bak** øyebrynet (lavere Z-verdi). Det er litt større enn brynet og har huket av **Ekskluder overliggende lag fra tekstur** slik at det maler ren panne-hud der brynet opprinnelig satt når brynet flytter seg.
   - **Brynlag (`Original Pose A` / referanse):** Selve øyebrynet (høyere Z-verdi) som klipper ut kun brynhårene og deformeres/flyttes i 0 % → 100 %.
2. **Mappe brynet stramt:**
   - Velg brynlaget i laglisten til høyre.
   - I **Start 0 %**, plasser konturpunktene tett rundt hele brynhåret (både overkant, underkant og ytterspiss). Ikke la konturen stikke opp i pannehåret!
   - I **Mål 100 %**, flytt/form punktene til ytterstillingen (f.eks. hevet, senket eller rynket) mens du beholder brynets tykkelse og form.
3. **Sjekk overgangen (0 % → 100 %):**
   - Dra overgangsspaken helt til 100 %.
   - Sjekk at det ikke ligger igjen en mørk skyggekant («spøkelsesbryn») der brynet startet, og at selve brynet beholder ren hårfarge uten hudstriper.
4. **Øvrige elementlag:**
   - Du kan også justere **Lash Booster (vektor-øyevipper)**, laste inn eget PNG/WebP-lag (**Eget redigerbart teksturlag**), endre Z-rekkefølge med pilene **Flytt lenger frem/bak**, eller låse/skjule lag.

---

### D. Munn
Velg **Munn** i verktøylinjen.

1. **Start 0 %:**
   - Plasser de 9 kontrollpunktene stramt langs munnvikene, overleppen, underleppen og munnens indre/nedre kant.
   - **Viktig:** Hold punktene tett på selve leppene. På poser der karakteren holder en hånd eller knoke nær haken, må ingen munnpunkter overlappe hånden!
2. **Mål 100 %:**
   - Juster munnvikene og leppebuen til ønsket ytterpunkt (f.eks. bredere smil, åpnere munn eller strammere uttrykk).
   - Se på **Trekantinversjonsvarsel** og **4-felts sammenligning**: ingen punkter må krysse over nabopunktene (da vrenges trekanten og bildet forvrenges).

---

## 4. Konfigurere parametere (`Mikromimikk`)

Gå til fanen **Mikromimikk**. Til høyre har du panelet med to underfaner:

### 1. `Parametere (motor)`
Her finner du alle live-spaker gruppert etter ansiktsdel:
- **Øyne** (blunk venstre/høyre, tungt lokk, åpne/vide øyne)
- **Blikk** (horisontalt X, vertikalt Y — du kan også klikke og dra direkte på lerretet for å styre blikket!)
- **Øyebryn** (løft, rynk, asymmetri / individuelle bryn)
- **Munn** (smil, åpning, munn-mål — posespesifikt nullpunkt)

For hvert parameter kan du dra spaken direkte og se resultatet i sanntid på karakteren.

### 2. `Signaler` (Sanntidssimulator)
Her kan du teste høyere-nivå styresignaler slik motoren vil motta dem i et spill:
- **Blikkmål:** `Mot bruker`, `Ned / oppgave`, `Se bort`
- **Tilstand:** `Engasjert`, `Lytter`, `Venter`, `Tenker`
- **Følelse & intensitet:** `Undring`, `Rolig`, `Mild kjedsomhet`, `Konsentrasjon`, `Glede` med intensitetsspak.

### Universell grunnposisjon (nullpunkt)
Øverst i venstre panel (**Følelsesuttrykk**) kan du:
- Justere **Øyelokk i universell grunnposisjon** hvis du vil at karakteren skal hvile litt mykere.
- Klikke **Lagre som universell grunnposisjon** for å gjøre nåværende spakverdier til standard nøytralstilling for posen.
- Klikke **Tilbakestill** for å gå tilbake til rå originalillustrasjon (0 %).

---

## 5. Lage nye uttrykk og følelser — og lagre dem som mål

I **Mikromimikk**-fanen ligger panelet **Følelsesuttrykk** til venstre. Her bygger du karakterens bibliotek av uttrykk (f.eks. *Undring*, *Aha!*, *Overrasket*, *Lurt smil*, *Skuffet*).

### Steg-for-steg: Opprett og lagre et uttrykk
1. Klikk **+ Nytt uttrykk** (eller **Dupliser uttrykk** på et som ligner).
2. Gi uttrykket et beskrivende navn i navnefeltet (f.eks. *Lurt smil*).
3. Velg **Mål**-stadiet i uttrykkspanelet.
4. Gå til **Parametere (motor)** til høyre og still inn **alle ønskede parametere** — for eksempel litt smalere øyne (tungt lokk), blikk svakt til siden, ett øyebryn lett hevet og et mildt smil på munnen.
5. Klikk **Lagre målposisjon** i **Følelsesuttrykk**-panelet.
   - *Tips:* Vil du kun oppdatere én del av ansiktet (f.eks. bare øyebrynene) uten å overskrive resten? Klikk gruppeknappen (**Lagre kun øyebryn / øyne / munn…**) i uttrykkspanelet!
   - Angrer du før lagring? Klikk **Forkast ulagrede spak-endringer**.
6. *(Valgfritt)* Hvis uttrykket skal starte fra en spesiell utgangsstilling i stedet for nøytral grunnposisjon, velg **Start**-stadiet, still inn spakene og lagre startposisjonen.
7. **Konfigurer timing og bevegelsesfølelse:**
   - **Inn-tid** (i tidels sekunder, f.eks. `0,4 s` for rask reaksjon eller `2,0 s` for rolig stemning) — bruk `−` / `+` eller spaken.
   - **Bevegelseskurve** (myk ease-in-out, rask start osv.).
   - **Holdetid i mål** (hvor lenge karakteren holder uttrykket før retur).
   - **Retur-tid** (hvor mykt ansiktet glir tilbake til nøytral).
8. Trykk **Spill** (▶) på uttrykket for å se hele bevegelsen live!

---

## 6. Sette opp en sekvens av uttrykk og overganger

Du kan kombinere uttrykk og grunnposisjoner på to måter avhengig av om du animerer innenfor én grunnposisjon eller på tvers av flere.

### A. Sekvens innenfor én grunnposisjon (`Mikromimikk`)
Nederst under lerretet i **Mikromimikk** ligger tidslinjen for testforløpet:
- Trykk **Spill testforløp** for å kjøre hele mikromimikk-sekvensen deterministisk.
- Bruk **−100 ms** og **+100 ms** for å hoppe bilde-for-bilde gjennom kritiske øyeblikk (som midt i et blunk eller et uttrykksskifte).
- Slå på **Gjenta sekvens** (loop) hvis du skal spille inn eller finpusse en kontinuerlig sløyfe.
- Skrubb tidslinjen direkte for å inspisere en bestemt tidsposisjon.

### B. Overganger mellom grunnposisjoner (`Overganger`)
Gå til fanen **Overganger** for å definere hvordan karakteren skifter kroppsspråk (f.eks. fra *Pose A — Kontakt* direkte til *Pose B — Tenker* eller *Pose F — Mot tap*):
1. Velg overgangen i listen til venstre (eller opprett en ny mellom to vilkårlige poser — Ava Studio fader **direkte** mellom startpose og målpose, uten å gå innom Pose A).
2. Sett **Varighet** (i tidels sekunder, f.eks. `0,5 s`–`0,6 s`) og **Kurve** (`easeInOut`).
3. Velg om overgangen skal være **toveis** (slik at samme innstilling gjelder tilbake).
4. *(Valgfritt)* Legg til **mellomposisjoner (in-betweens)** hvis du vil ha ekstra mellomsteg i en større hode- eller armbevegelse.
5. Trykk **Spill overgang** for å verifisere at skiftet er helt mykt.

### C. Regissere en hel «filmsnutt» med både posebytte og uttrykk (`Ava Player`)
Gå til fanen **Ava Player**:
- Her kan du fyre av en serie hendelser i sanntid (f.eks. *Hilsen* → *Tenker over brettet* → *Aha! Taktikk funnet* → *Seier / sjakkmatt!*) mens automatisk blunking kjører i bakgrunnen.
- I loggen til høyre ser du de eksakte `player.send(...)`-kommandoene som ble kjørt, slik at du kan gjenskape eksakt samme regisserte sekvens i kode eller i AvaChess.

---

## 7. Eksportere en animert filmsnutt

### Hva Ava Studio 2.0 eksporterer direkte i dag
Ava Studio 2.0 er bygget som en lettvekts sanntids-avatar-motor, og eksporterer derfor **interaktive karakterpakker** (JSON og Firestore) som spiller av uttrykk og overganger live i 60 fps i nettleseren. **Direkte eksport til videofil (`.mp4` / `.webm`) er foreløpig ikke en innebygd knapp i Studio.**

### Slik lager du en videofil (MP4/WebM) av sekvensen i dag
1. **Forbered visningen:** Åpne **Mikromimikk** (for testforløp/uttrykk) eller **Ava Player** (for full sekvens med posebytter). Sørg for at feilsøkingslag er slått av.
2. **Alternativ 1 — Raskest på Windows (innebygd):**
   - Trykk **`Win + Shift + R`** (Windows Utklippsverktøy — videoopptak) og dra en ramme stramt rundt karakter-lerretet.
   - Trykk **Start**, spill av sekvensen/uttrykkene i Ava Studio, og trykk **Stopp**. Du får en ferdig `.mp4`-fil umiddelbart.
   - *(Alternativt bruk `Win + Alt + R` med Xbox Game Bar for hele vinduet.)*
3. **Alternativ 2 — Høyest kvalitet (OBS Studio):**
   - Legg til en *Window Capture* på nettleservinduet, beskjær med `Alt + dra` til nøyaktig lerretet (f.eks. 600×600), og ta opp i 60 fps MP4/MKV.
4. *(Tips for fremtiden)* Hvis du ofte trenger ett-klikks videoeksport fra tidslinjen, kan vi enkelt legge til en innebygd **Eksporter video (.webm)**-knapp som bruker nettleserens `canvas.captureStream(60)` + `MediaRecorder` rett fra lerretet!

---

## 8. Eksportere og publisere en avatar til AvaChess

Ava Studio 2.0 har et bevisst skille mellom **arbeidsutkastet** ditt i Studio og den **publiserte produksjonsversjonen** som AvaChess laster inn. Dermed kan du eksperimentere fritt uten å ødelegge spillet.

### Metode 1: Publiser direkte til AvaChess via Firestore (anbefalt)
1. Gå til fanen **Versjoner**.
2. I høyre kolonne (**Permanent Firestore-synkronisering**), kontroller at riktig Firebase-prosjekt (f.eks. `avachess-prod`) er koblet til og har grønn status.
3. Klikk **Publiser til AvaChess**.
4. Studio gjør følgende automatisk:
   - Validerer at alle grunnposisjoner har gyldig topologi (0 trekantinversjoner).
   - Pakker en frosset, optimalisert produksjonsversjon.
   - Lagrer den i Firestore-samlingen **`ava_published_characters`**, som **AvaChess** leser fra (med lokal caching for å spare Firestore-lesinger).

### Metode 2: Eksporter som JSON-karakterpakke (sikkerhetskopi / offline / deling)
1. Klikk **Eksporter pakke** øverst til høyre i toppmenyen — eller **Last ned JSON-karakterpakke** under **Versjoner**.
2. Du får en validert `.json`-fil med gjeldende skjemaversjon som inneholder alle grunnposisjoner, ArtMesh-rigger, Z-lag, parametere, følelsesuttrykk og overganger.
3. For å laste pakken inn igjen senere (eller overføre til en annen maskin): gå til **Versjoner** → **Importer og valider JSON-pakke** og dra `.json`-filen inn i slippfeltet.

### Teste AvaChess-integrasjonen før publisering
Åpne fanen **Ava Player** og klikk gjennom alle sjakkhendelsene til høyre:
- *Hilsen / partistart*, *Spillerens tur*, *Tenker (studerer brettet)*, *Tenker hardt*, *Funderer*, *Aha! Taktikk funnet*, *Tabbe / Overrasket*, *Går mot tap*, *Seier / sjakkmatt!* og *Spilleren venter lenge*.
Kontroller at alle overganger, øyeblink, blikkretninger og uttrykk ser naturlige ut før du publiserer.

---

## 9. Feilsøking: Øyebryn, dobbel munn, forvridd ansikt m.m.

Her er årsakene til — og den raskeste løsningen på — de vanligste visuelle problemene i Ava Studio 2.0:

| Symptom | Hvorfor det skjer | Slik fikser du det i Studio |
| :--- | :--- | :--- |
| **Øyebryn har delt seg / sprukket opp i biter** | Et kontrollpunkt på overkanten og underkanten av brynet har krysset hverandre (trekantinversjon), eller et punkt i Mål 100 % er dratt mye lenger enn nabopunktene. | Gå til **ArtMesh-editor → Øyebryn & Z-lag**, slå på **Trådnett (ArtMesh)** og **Trekantinversjonsvarsel**. Flytt de røde/kryssende punktene fra hverandre i **Mål 100 %** til varselet viser **0 inversjoner**. |
| **Mørk «spøkelseskant» ligger igjen bak flyttet øyebryn** | Konturen på brynet (og hudrekonstruksjonslaget bak) er 1–3 piksler for trang i Start 0 %, slik at ytterkanten av brynhårene blir liggende igjen på originalbildet. | Gå til **Øyebryn & Z-lag**, velg **Start 0 %** og utvid de punktene der kanten synes med et par piksler utover. Kontroller også at hudrekonstruksjonslaget (`el_skin_brow_*`) er **synlig**, ligger **bak** brynet i Z-rekkefølge, og har huket av **Ekskluder overliggende lag fra tekstur**. |
| **Øyebrynet får hudfarge eller striper fra håret** | Enten stikker brynkonturen i **Start 0 %** for høyt opp i pannehåret, eller hudrekonstruksjonslaget mangler ekskludering av brynlaget. | Stram øvre kant av brynkonturen i **Start 0 %** så den kun dekker brynet. Sjekk i høyre panel at hudlaget ekskluderer riktig brynlag. |
| **Munn viser dobbelt bilde (doble lepper / skyggemunn)** | Det opprinnelige munn-bildet skinner gjennom fordi munnkonturen i **Start 0 %** ikke dekker hele leppe- eller munnvik-området, eller munnens mål-posisjon er flyttet lenger ut enn selve warp-regionen dekker. | Gå til **ArtMesh-editor → Munn**. I **Start 0 %**, sørg for at ytterpunktene dekker hele leppelinjen og munnvikene helt ut til ytterkantene (men uten å treffe fingre/hake). Hold bevegelsen i **Mål 100 %** moderat og jevn, og sjekk **4-felts sammenligning**. |
| **Forvridd / «smeltet» ansikt i bevegelse** | En eller flere trekanter i øyelokk-, bryn- eller munn-meshet har vrengt seg (**trekantinversjon**), eller et punkt ble flyttet med **Speil** aktivert på et skråstilt hode. | Slå på **Trekantinversjonsvarsel** og **Trådnett (ArtMesh)**. Se etter rødt varsel i bunnlinjen/stadiestripene. Slå av **Speil**, rett opp punktene som krysser hverandre, og verifiser at alle stadier viser **OK**. |
| **Hvit glipe (sklera) under øyelokket ved 100 % blunk** | Øvre lokkpunkter eller øyekroker i **Mål 100 %** når ikke helt ned til nedre øyekant — spesielt vanlig på hoder som ser oppover eller er vinklet. | Gå til **ArtMesh-editor → Øyelokk: Blunk**, sett overgangen til **100 %** og dra det aktuelle øvre lokkpunktet eller øyekroken litt lenger ned over nedre kant til glipen forsvinner helt. |
| **Hvit ring rundt iris, eller vipper dras med når øyet ser til siden** | **Iris-radius** er satt litt for stor (tar med hvit sklera rundt irisen), eller øyelokksbuen i **Start 0 %** ligger for høyt over den ekte vippekanten. | Gå til **ArtMesh-editor → Iris / Blikk** og reduser **Iris-radius** litt. Sjekk deretter under **Øyelokk: Blunk (Start 0 %)** at øvre lokkpunkter følger selve vippekanten stramt. |
| **Fingre, hår eller kinn dras med når munn/bryn beveger seg** | Konturpunktene eller munn-regionen i **Start 0 %** strekker seg inn i hånden, pannehåret eller kinnet. | Trekk punktene i **Start 0 %** strammere inn mot selve leppen/brynet. Bruk zoom (`250 %`) for å plassere punktene med pikselpresisjon. |
| **Rød knapp `Firestore-feil` i toppmenyen** | Manglende nettverk, utløpte rettigheter eller feil prosjekt-ID/regler i Firestore. Lokale endringer er likevel trygge i nettleseren (IndexedDB). | Klikk på statusknappen for å åpne **Versjoner**, kontroller Firebase-prosjekt-ID og tilkobling, og ta gjerne en **Last ned JSON-karakterpakke** som ekstra sikkerhetskopi. |

---

## 10. Gode vaner og huskeliste før publisering

Ting det er lett å glemme — men som sparer deg for mye tid:

1. **Lag et navngitt sjekkpunkt før store endringer:** Gå til **Versjoner → Navngitte versjoner**, gi versjonen et navn (f.eks. *«Lucas v1 før munn-justering»*) og klikk **Lagre ny versjon**. Da kan du alltid rulle tilbake med ett klikk.
2. **Sjekk alltid `4-felts sammenligning`:** En pose kan se perfekt ut på 0 % og 100 %, men vrenge seg på 50 %. 4-felts visningen avslører slike feil med én gang.
3. **Pass på `Speil`-knappen:** Speiling er gull verdt på symmetriske frontbilder (som Pose A), men må slås **av** så snart hodet er vinklet (3/4-profil, hode på skakke osv.).
4. **Husk riktig rekkefølge i arbeidet:**
   - **Poser** (bilder) → **ArtMesh-editor** (stram mapping + 0 inversjoner) → **Mikromimikk** (parametere + følelsesuttrykk) → **Overganger** (pose-til-pose) → **Ava Player** (full test) → **Versjoner** (sjekkpunkt + **Publiser til AvaChess**).
5. **Eksporter en JSON-sikkerhetskopi** når en karakter er helt ferdig — da har du alltid en portabel fil uavhengig av nettleser og sky.
