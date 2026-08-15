# Product

## Register

product

## Users

Un singur om: proprietarul-operator al unui atelier CNC mic. Lucrează alternativ
în două locuri — **la birou**, așezat, cu mouse și tastatură, când încarcă inventarul
sau se uită peste rapoarte; și **în atelier, lângă mașină**, în picioare, grăbit,
uneori cu mâinile murdare, sub lumină de neon sau geam puternic.

Nu e om de calculatoare. Meseria lui e prelucrarea, nu introducerea de date.
Fiecare secundă petrecută în aplicație e o secundă furată de la mașină — deci
aplicația trebuie să ceară cât mai puțin și să dea cât mai repede.

Patru lucruri le face aproape zilnic, toate la fel de importante:

1. **Caută o sculă** — „am freză de 8 cu rază? unde e? mai e bună?"
2. **Notează producția zilei** — introducere în serie, la 15:00
3. **Vede ce e scadent** — scule consumate, mentenanță, termene depășite
4. **Adaugă scule noi** — mai ales la început, când încarcă inventarul existent

## Product Purpose

Ține evidența a tot ce se consumă și se uzează într-un atelier CNC — scule
așchietoare, mașini, portscule, instrumente de măsură, consumabile — și **avertizează
înainte ca lipsa să doară**: o freză care și-a atins durata de viață, o mentenanță
scadentă, un șubler necalibrat, emulsia pe terminate, un termen depășit.

În plus, ține un jurnal zilnic al pieselor produse, pe categorii definite de utilizator.

Succesul nu e „am o bază de date frumoasă". Succesul e: **nu s-a oprit lucrul pentru
că a lipsit ceva ce se putea prevedea**, și la sfârșitul lunii știe ce a ieșit din atelier
fără să reconstituie din memorie.

## Brand Personality

**Sobru, sincer, prompt.**

Vorbește ca un coleg competent care îți spune ce trebuie făcut și tace în rest.
Fără entuziasm fals, fără felicitări pentru că ai bifat un task, fără metafore.
Cifrele sunt cifre. O sculă uzată e „uzată", nu „necesită atenție".

Când aplicația întrerupe utilizatorul, o face pentru că merită întrerupt — și spune
imediat ce e de făcut, nu doar că ceva s-a întâmplat.

## Anti-references

- **Dashboard-uri SaaS cu metrici uriașe și gradient.** Numărul mare cu eticheta
  mică și trei statistici de sprijin nu spune nimic într-un atelier. Aici informația
  utilă e o listă, nu un scor.
- **Ecrane de ERP industrial înghesuite** — 200 de câmpuri minuscule, taburi în taburi,
  coduri criptice. Densitatea e bună, ilizibilitatea nu.
- **Aplicații de productivitate „gamificate".** Fără insigne, fără serii de zile
  consecutive, fără încurajări. Nu e o aplicație de obiceiuri, e o unealtă de atelier.
- **Notificări care nu spun nimic.** „Ai 3 notificări noi" e inutil; „Freza 6mm #2 a
  atins durata de viață" e util.

## Design Principles

1. **Ce faci des e la un pas, nu la trei.** Căutarea și notarea producției sunt
   acțiunile zilnice — trebuie să fie accesibile imediat, de la tastatură, fără
   navigare prin meniuri.

2. **Aplicația vorbește prima.** Utilizatorul nu trebuie să-și amintească să verifice
   nimic. Dacă ceva e scadent, aplicația îl caută pe el — și de aceea are dreptul să
   întrerupă doar când chiar contează.

3. **Introducerea de date nu trebuie să doară.** Tastatură înainte de mouse: Tab și
   Enter duc formularul până la capăt. Ce se poate deduce se completează singur.
   Un rând introdus greșit se corectează, nu se reintroduce.

4. **Densitate unde e informație, spațiu unde e decizie.** Inventarul și producția
   sunt tabele dense — vrei să vezi mult dintr-o privire. Panoul, alertele și setările
   sunt aerisite — acolo iei decizii, nu scanezi.

5. **Niciodată doar culoarea.** Fiecare stare are text sau formă, nu doar o bulină
   colorată. Se citește și pe un monitor prost, sub neon, dintr-o privire de la doi metri.

## Accessibility & Inclusion

Țintă **WCAG 2.2 AA**. Utilizatorul nu a semnalat nevoi speciale de vedere, dar
contextul de atelier impune oricum:

- Contrast peste minim pentru text de corp — ecranul e privit sub neon sau lumină
  de geam, uneori de la distanță
- **Navigare completă de la tastatură**, cu focus vizibil peste tot — nu doar o
  facilitate de accesibilitate, ci calea principală de introducere a datelor
- Stările nu se transmit numai prin culoare (vezi principiul 5)
- `prefers-reduced-motion` respectat
- Temă deschisă și întunecată, ambele complete — atelier luminos ziua, birou seara
