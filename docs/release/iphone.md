# The iPhone app: from a commit to TestFlight, and to the App Store

The workflow is `.github/workflows/native.yml`. The plan for the app is in the design notes (DESIGN-IPHONE).

## What happens

- **Every change to the app on main** is built and tested on a small and a large iPhone, light and dark. The pictures are kept with the run (artifact `iphone-pictures`).
- **If that passes**, the same build is signed and sent to TestFlight. Nobody presses anything.
- **Full release:** run the workflow by hand from main with `store_tag` set to the release tag and `build_number` set to the build you tried, as TestFlight shows it. Exactly that build goes to Apple's review, or nothing does. The tag must be on main. Nothing is built again. Ivan says yes first, and the run shows the number there.
- **Before a key is used,** the run checks that its environment exists and is protected. A failed build or test on main turns the run red, so a missing beta is noticed.
- The build number is the number of commits, so one commit always has one number.

## Set up once, before the first run

Done by a person with admin rights at Apple and on GitHub. Nothing here is in the code.

1. At Apple: register the app ID `ai.vyre.app` (team SC8RPNCZNL) and create the app "Vyre" in App Store Connect.
2. A certificate of type "Apple Distribution", exported with its key as a `.p12` with a password.
3. A provisioning profile of type "App Store" for `ai.vyre.app` with that certificate.
4. **Two** team API keys (an individual key does not work; no Admin key is needed):
   - for the beta, role **Developer**: Apple lets it upload a build and not submit an app;
   - for the App Store, role **App Manager**.
   Never put the App Manager key in the beta environment: that one asks nobody.
5. On GitHub, two environments, both with "selected branches" and only `main` (no tags). **Make them before this workflow reaches main:** GitHub makes a missing one by itself, open to every branch.
   - `ios-beta`, no reviewer. Secrets: the Developer key (`APPLE_API_KEY` is the text of the .p8, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`), `IPHONE_CERT_P12` (base64), `IPHONE_CERT_PASSWORD`, `IPHONE_PROFILE` (base64).
   - `ios-store`, reviewer irfad7 and nobody else, "Allow administrators to bypass" unticked, "Prevent self-review" left off. Secrets: the three `APPLE_API_*` of the App Manager key.
6. In App Store Connect, once: description, pictures, privacy answers, age rating. The store step does not fill these.

The certificate and the profile run out after a year and are then made again.

## Not proven yet

Nothing here has run on GitHub or against Apple. The first run has to show:

- the unsigned build signs and Apple accepts the upload with a Developer key;
- the run may read the two environments (if not, it stops before any key is used);
- the two simulators can be made on the `macos-26` machine;
- a pull request, a tag and another branch are refused by both environments (one real try each).

Not built yet: an app extension (for notifications) needs its own profile and signing step. The script signs only Frameworks inside the app.
