# Universell justerbar grunnposisjon for hele Ava Studio

Gjør den lagrede **Grunnposisjonen** (f.eks. litt mer avslappede/senkede øyelokk, justerte bryn, blikk eller munn i hvile) til én felles, autoritativ sannhetskilde som gjelder universelt i hele applikasjonen – i **Referanse**, **ArtMesh-editor**, **Mikromimikk**, **Følelsesuttrykk**, **Test blunk**, **Første testforløp** og **Signaler og API** – samtidig som originalillustrasjonen alltid bevares 100 % uendret.

---

## Brukeravklaringer og kritiske valg

> [!IMPORTANT]
> Følgende prinsipper er bekreftet av brukeren og styrer hele løsningen:

- **To komplementære måter å justere grunnposisjonen på:** Brukeren kan både finjustere elementene raskt med spaker (**Øyelokk**, **Iris / Blikk**, **Øyebryn**, **Munn**, **Kinn**) *og* justere geometrien direkte ved å dra kontrollpunkter i **Start 0 %** i ArtMesh-editoren.
- **Nytt hvilepunkt med full uttrykksfrihet:** Den lagrede grunnposisjonen blir nytt universelt 0 %-hvilepunkt overalt (hvile, blunkestart/slutt, følelsesstart, testforløp og signaler), men reaksjonsuttrykk som **Overrasket** kan fortsatt åpne øynene videre opp mot og forbi den opprinnelige illustrasjonen.
- **Universell synlighet med bevart original:** Den lagrede grunnposisjonen vises overalt (**Referanse**, **ArtMesh-editor** og **Mikromimikk**), mens den opprinnelige illustrasjonen alltid bevares urørt med 1-klikks sammenligning.

---

## 1. Oversikt og kjernekonsept

- **Problemet som løses:** I den opprinnelige referanseillustrasjonen har Ava noe vidåpne øyne. Tidligere gjaldt en justert nøytral posisjon kun lokalt når man trykket *Vis nøytral* i Følelsesuttrykk, mens Referanse, ArtMesh-editoren, *Test blunk*, *Første testforløp* og *Signaler og API* falt tilbake til rå originalillustrasjon (`0,0`).
- **Løsningen:** Vi løfter `neutralBaseline` (kombinert med eventuelle manuelle `Start 0 %`-justeringer i ArtMesh) til en **Universell grunnposisjon** som driver hele rendringskjeden:
  - Senker brukeren øyelokkene f.eks. `20 %` i grunnposisjonen, vises Ava automatisk med roligere, mer naturlige øyelokk overalt i studioet.
  - Når hun blunker, går øyelokket jevnt fra `20 %` (ny hvile) → `100 %` (lukket) → tilbake til `20 %` (ny hvile) – aldri tilbake til stivt oppsperrede øyne.
  - Når **Overrasket** utløses, interpolerer uttrykket fritt fra `20 %` hvile opp til vidåpne øyne (`eyeWide`), fordi den urørte originalteksturen alltid ligger under.

---

## 2. Brukeropplevelse og visuelt design

### Arbeidsflyt steg for steg

1. **Juster grunnposisjonen via spaker (i Mikromimikk eller direkte i ArtMesh-editoren):**
   - I **Mikromimikk → Følelsesuttrykk** finnes øverst en utvidet **Universell grunnposisjon**-seksjon (med rask tilgang til spakene for *Øyelokk*, *Iris / Blikk*, *Øyebryn*, *Munn* og *Kinn*, inkludert en egen tydelig **Øyelokk hvile (senk lokk)**-kontroll for umiddelbar justering uten å lete).
   - I **ArtMesh-editoren** får brukeren en egen kompakt **Grunnposisjon (hvile)**-kontroll i høyre inspektorpanel (og en diskret visningsbryter `Grunnposisjon | Original` i verktøylinjen), slik at man kan finjustere hvilehøyde på øyelokk, bryn, blikk eller munn *samtidig* som man kan dra individuelle **Start 0 %**-kontrollpunkter på kurvene.
   - Klikk **Lagre som universell grunnposisjon** (med mulighet til å lagre samlet eller per elementgruppe) oppdaterer hele applikasjonen umiddelbart og støtter `Ctrl+Z` Angre/Gjør om.
2. **Se resultatet overalt – med uendret original ett klikk unna:**
   - **Referanse-fanen:** Hovedforhåndsvisningen viser aktiv **Universell grunnposisjon** som standard, med en ren to-knapps bryter (`Universell grunnposisjon` | `Originalillustrasjon`) og nøktern statuslinje som viser hvilke elementer som er tilpasset fra originalen, pluss **Tilbakestill til original**.
   - **ArtMesh-editoren:** Ved `Start 0 %` og under hele overgangen (`0–100 %`) gjenspeiles den lagrede universelle grunnposisjonen i både hovedlerretet, 4-felts sammenligning og de 5 kontrollrutene nederst. For eksempel starter **Øyelokk: Blunk** på brukerens nye rolige øyelokkshøyde ved `0 %` og lukker helt ved `100 %`, mens øvrige ansiktsdeler holder grunnposisjonen. En egen bryter i verktøylinjen lar brukeren når som helst se **Rå original** som referanse.
   - **Mikromimikk-fanen:**
     - **Følelsesuttrykk** arver automatisk ny grunnposisjon som `Start 0 %` for alle følelser med felles nøytral start, mens **Overrasket** beholder full oppsperring (`eyeWide`) og returnerer mykt til ny hvile.
     - **Test blunk** blunker fra ny hvile til lukket og tilbake til ny hvile.
     - **Første testforløp** og **Signaler og API** bruker ny grunnposisjon som utgangspunkt for rolig hvile og overganger.

### Visuell identitet og layout-disiplin

- **Konsistent mørk studioflate:** Samme 60-30-10 fordeling (`#0B0D11` lerret, `#12151C` sidepaneler, `#191D26` knapper, `#E59A3C` rav-aksent for aktiv lagring/tilstand) og tynne hårlinjer uten nestede kortbokser.
- **Ren, saklig metadata uten pill-kapsler:** Tilpasset status vises som diskret tekst med skilletegn (f.eks. `Tilpasset · Øyelokk, Bryn`), med tabulære tall (`font-mono tabular-nums`) for alle prosent- og koordinatverdier.
- **Enkeltlinje-kontroller:** Alle brytere og lagringsknapper forblir på én linje (`whitespace-nowrap shrink-0`) uten avklipping i 1440 px studiooppsett.

---

## 3. Nøkkelbeslutninger og avveininger

- **Beslutning 1: Ikke-destruktiv universell grunnposisjon over bevart original**
  - *Valgt løsning:* Originalillustrasjonen lagres og brukes alltid uendret som teksturreferanse, mens den universelle grunnposisjonen representeres som et felles lagret hvilelag (`neutralBaseline` + ArtMesh `Start 0 %`-geometri) som påføres i hele rendringsmotoren.
  - *Hvorfor:* Sikrer at man når som helst kan sammenligne med eller tilbakestille til originalen, og gjør det matematisk mulig for uttrykk som **Overrasket** å åpne øynene mer enn hvileposisjonen uten teksturtap eller forvrengning.
  - *Alternativer vurdert:* Å "bake" senkede øyelokk permanent inn i referansebildet ble forkastet fordi det ville ødelagt åpne øyne for *Overrasket* og brutt prinsippet om uendret originalillustrasjon.

- **Beslutning 2: Kontinuerlig blunk- og lokk-blanding fra ny hvileposisjon**
  - *Valgt løsning:* Når øyelokkene er senket litt i grunnposisjonen (via `eyeSquint` eller `eyeBlink` i `neutralBaseline`), interpolerer blunk og *Tungt lokk* fra hvilenivået opp mot `100 %` lukket, mens positiv `eyeWide` (f.eks. *Overrasket*) gradvis løfter øyelokket helt forbi hvilenivået.
  - *Hvorfor:* Hindrer både "hopp" ved starten av et blunk og unaturlig stive øyne når blunket eller en følelse avsluttes.

- **Beslutning 3: Delta-basert kobling mot Første testforløp og Signaler**
  - *Valgt løsning:* Både det deterministiske testforløpet og signalmotoren (`attention`, `activity`, `emotion`) beregnes relativt til `neutralBaseline` som ankerpunkt, i stedet for hardkodede nullverdier.
  - *Hvorfor:* Når brukeren lagrer én ny grunnposisjon, respekteres den automatisk overalt i sanntidsmotoren uten manuell omkalibrering av tidslinjer eller signaler.

---

## 4. Teknisk arkitektur og datastrategi

### System- og dataflyt for Universell grunnposisjon

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                     Autoritativ Karaktertilstand (BasePose)                │
│  • Originalillustrasjon (uendret referanse)                                │
│  • Universell grunnposisjon: neutralBaseline (5 elementgrupper)            │
│  • ArtMesh Start 0 %-geometri (øyelokk, iris, øyebryn/Z-lag, munn)         │
│                         (IndexedDB + Undo/Redo + JSON)                     │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │  leser & skriver samme sannhetskilde
       ┌────────────────────────┼────────────────────────┐
       ▼                        ▼                        ▼
┌──────────────┐       ┌─────────────────┐      ┌──────────────────────────┐
│  Referanse   │       │ ArtMesh-editor  │      │       Mikromimikk        │
│              │       │                 │      │                          │
│ • Viser      │       │ • Start 0 %     │      │ • Følelsesuttrykk        │
│   aktiv      │       │   starter i ny  │      │   (Start = grunnpos.)    │
│   grunnpos.  │       │   grunnposisjon │      │ • Overrasket kan åpne    │
│ • 1-klikks   │       │ • Juster både   │      │   mer enn hvile (eyeWide)│
│   bryter til │       │   spaker &      │      │ • Test blunk fra/til     │
│   Original   │       │   ArtMesh-punkt │      │   ny hvile               │
│ • Tilbakest. │       │ • Bryter:       │      │ • Testforløp & Signaler  │
│   til orig.  │       │   Grunnpos./Rå  │      │   ankret i grunnposisjon │
└──────────────┘       └─────────────────┘      └──────────────────────────┘
```

### Datamodell og tilstand

- **Felles hvilekilde (`getPoseNeutralBaseline(pose)`):** Allerede introdusert på `BasePose.neutralBaseline`, nå oppgradert til å være universell input for:
  - **Referanse-forhåndsvisning:** Rendrer `renderAvaFrame(ctx, pose, assets, neutralBaseline)` når *Universell grunnposisjon* er valgt, eller rå `assets.referenceCanvas` når *Originalillustrasjon* er valgt.
  - **ArtMesh-editor (`renderArtMeshEditorFrame`):** Tar imot en valgfri `applyUniversalBasePose: boolean` (standard `true`). Når aktiv:
    - Ikke-redigerte ansiktsregioner rendres i sin lagrede universelle grunnposisjon (så hele ansiktet ser riktig ut mens man jobber).
    - I **Øyelokk: Blunk** og **Tungt lokk** blandes `t = 0..1` jevnt fra grunnposisjonens hvilelukking til `100 %` målform (mens `t = 0` i **Iris / Blikk** holder grunnposisjonens rolige øyelokk og iris-utgangspunkt).
    - I **Øyebryn & Z-lag** og **Munn** gjenspeiles grunnposisjonens øyelokk og øvrige elementer rundt det valgte elementet.
  - **Mikromimikk-motor (`evaluateTestSequence`, `applyPlayerSignal`, `handleTriggerBlinkNow`):** Mottar `neutralBaseline` slik at hvileposisjon, blunk-start/slutt, rolig ventende fase og signal-retur alltid lander eksakt i brukerens lagrede grunnposisjon, mens høyere verdier (som *Overrasket* `eyeWide`) overstyrer hvilelukkingen mykt og naturlig.

### Interaktiv komponent- og tilstandskobling

- **Hurtigjustering av øyelokk og elementer i grunnposisjon (både i Mikromimikk og ArtMesh-editor):**
  - Egen rask **Hvile-justering** for øyelokk (senk/slapp av øvre lokk for venstre, høyre eller begge øyne), pluss tilgang til alle 5 elementgrupper og direkte lagring med 1 klikk.
  - Endringer skrevet til `pose.neutralBaseline` (eller til ArtMesh `Start 0 %`-punkter) slår umiddelbart igjennom i alle tre faner (**Referanse**, **ArtMesh-editor**, **Mikromimikk**), synkroniserer alle følelsesuttrykk med felles nøytral start, lagres automatisk til lokal IndexedDB og kan angres med `Ctrl+Z`.
- **Tilbakestill til original:** En tydelig, trygg knapp for å nullstille `neutralBaseline` tilbake til uendret originalillustrasjon (med Angre-støtte), slik at brukeren fritt kan eksperimentere med ulike hvileuttrykk.
