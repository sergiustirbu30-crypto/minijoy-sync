# Sincronizare rezervări MiniJoy

La fiecare 15 minute, GitHub rulează `sync.mjs`, care:

1. citește cererile din **Jetpack → Form Responses** (doar cele din *Inbox*) și lista de pe pagina privată **Blocări manuale**;
2. marchează intervalele ocupate în calendarul de pe pagina **Rezervare** (verde / galben / roșu, plus „Ore ocupate”);
3. scoate intervalele ocupate din calendarul și din lista „Data și ora” a paginilor de formular (doar pentru tipul de zi afectat: Luni–Joi sau Vineri–Duminică).

**Anulare:** muți cererea la *Trash* în Jetpack → la următoarea rulare intervalul redevine liber. Cererile marcate *Spam* nu blochează nimic.

O dată pe săptămână (luni) și la început de lună se refac toate paginile, ca zilele trecute să devină gri și calendarul să înceapă mereu cu luna curentă (13 luni înainte).

## Configurare (o singură dată)

1. **Aplicație WordPress.com:** intră pe <https://developer.wordpress.com/apps/new> și completează:
   - *Name*: `MiniJoy sync` · *Description*: orice · *Website URL*: `https://minijoy8.wordpress.com`
   - *Redirect URLs*: `http://localhost:8765/callback` · *Type*: **Web**
   - După creare, notează **Client ID** și **Client Secret**.
2. **Token:** în folderul acesta rulează `node --use-system-ca obtine-token.mjs`, copiază Client Secret-ul (scriptul îl preia singur din clipboard), aprobă accesul în browser; tokenul ajunge în clipboard, fără să fie afișat.
3. **GitHub:** în repository → *Settings → Secrets and variables → Actions → New repository secret*: nume `WPCOM_TOKEN`, valoare = tokenul.
4. **Test:** *Actions → Sincronizare rezervări → Run workflow*. Rularea trebuie să se termine cu bifă verde.

## Dacă ceva nu merge

- GitHub îți trimite e-mail când o rulare eșuează; următoarea rulare reîncearcă automat.
- *Run workflow* cu opțiunea **Reface toate paginile** regenerează tot (durează ~15 minute).
- Dacă tokenul e revocat sau parola contului se schimbă, repetă pașii 2–3.
