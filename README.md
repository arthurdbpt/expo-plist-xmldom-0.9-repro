# `@expo/plist` breaks under `@xmldom/xmldom@0.9.x`

Minimal reproduction for an `expo/expo` issue: `@expo/plist` (still `0.8.1`, the
latest published version as of this writing) has never been adapted for
`@xmldom/xmldom@0.9.x`'s breaking changes. This breaks `expo prebuild`'s iOS
base mods, which use `@expo/plist` to read `Info.plist` and `*.entitlements`.

Two independent bugs surface once `@xmldom/xmldom` resolves to `0.9.x`, both
inside `@expo/plist`'s `parse()`:

1. **Missing `mimeType` argument.** `@xmldom/xmldom` made
   `DOMParser.parseFromString`'s second argument required starting at
   `0.9.0-beta.1`. `@expo/plist` never passes it.
2. **Leading whitespace before the XML declaration is rejected.** `0.9.x`'s
   SAX parser is stricter than `0.8.x` and rejects any character before
   `<?xml version="1.0"?>`. Real-world `.entitlements` files commonly ship
   with a leading newline (confirmed via hex dump on our own project's
   `ios/*/**.entitlements`).

Both bugs are in the same line of `@expo/plist`'s `parse.ts` (compiled to
`build/parse.js`):

```ts
const doc = new DOMParser({ errorHandler() {} }).parseFromString(xml);
```

## Versions

| Package | Version | Note |
|---|---|---|
| `@expo/plist` | `0.8.1` | latest on npm at time of writing — not version-specific to an older pin; also hit in production on `0.7.0` |
| `@xmldom/xmldom` | `0.9.11` | forced via `overrides`, see below |
| `expo` | `~57.0.14` | |
| Node | `v20.14.0` | |
| npm | `10.7.0` | |

## Setup

This is a blank Expo app (`npx create-expo-app@latest --template blank`) with
one change: an `overrides` entry forcing `@xmldom/xmldom` to `0.9.x`, and
`ios.associatedDomains` set in `app.json` so `expo prebuild` also has to
generate an entitlements file.

```bash
git clone https://github.com/arthurdbpt/expo-plist-xmldom-0.9-repro
cd expo-plist-xmldom-0.9-repro
npm install
npx expo prebuild --platform ios
```

`package.json` forces the `0.9.x` resolution the same way a real project
would to pick up the xmldom security fix:

```json
"overrides": {
  "@xmldom/xmldom": "0.9.11"
}
```

Without this override, `@expo/plist`'s declared range (`^0.8.8`) resolves to
`0.8.x` and `expo prebuild` succeeds — this override is the trigger condition.

## Steps to reproduce

**Platform:** iOS (the failing code path is `withIosInfoPlistBaseMod` /
`withIosEntitlementsBaseMod`, both iOS-only base mods)
**Environment:** local `expo prebuild` (continuous native generation /
CNG), not Expo Go or a standalone build — the crash happens before a build
would even start
**Package manager:** npm

1. `npm install`
2. `npx expo prebuild --platform ios`
3. **Expected:** prebuild generates `ios/` normally, using the `Info.plist`
   and `.entitlements` templates.
4. **Actual:** prebuild fails immediately with:
   ```
   TypeError: [ios.infoPlist]: withIosInfoPlistBaseMod: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.
   ```

### Actual prebuild output

```
- Creating native directory (./ios)
✔ Created native directory
- Updating package.json
✔ Updated package.json
- Running prebuild
✖ Prebuild failed
TypeError: [ios.infoPlist]: withIosInfoPlistBaseMod: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.
TypeError: [ios.infoPlist]: withIosInfoPlistBaseMod: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.
    at DOMParser.parseFromString (node_modules/@xmldom/xmldom/lib/dom-parser.js:222:9)
    at Object.parse (node_modules/@expo/plist/build/parse.js:69:64)
    at read (node_modules/@expo/config-plugins/build/plugins/withIosBaseMods.js:289:39)
    at async action (node_modules/@expo/config-plugins/build/plugins/createBaseMod.js:57:30)
    at async interceptingMod (node_modules/@expo/config-plugins/build/plugins/withMod.js:102:21)
    at async evalModsAsync (node_modules/@expo/config-plugins/build/plugins/mod-compiler.js:203:25)
    at async compileModsAsync (node_modules/@expo/config-plugins/build/plugins/mod-compiler.js:120:10)
    at async configureProjectAsync (node_modules/expo/node_modules/@expo/cli/build/src/prebuild/configureProjectAsync.js:92:14)
    at async prebuildAsync (node_modules/expo/node_modules/@expo/cli/build/src/prebuild/prebuildAsync.js:181:9)
```

Bug 1 (missing `mimeType`) throws on the very first plist parsed
(`Info.plist`), before the entitlements mod — which would hit Bug 2 (leading
whitespace) — ever runs. Bug 1 masks Bug 2 entirely in an unpatched install.

## Isolating each bug directly (`repro.js`)

For faster iteration than re-running `prebuild`, `repro.js` calls
`@expo/plist`'s `parse()` directly with the same inputs `expo prebuild` feeds
it:

```bash
node repro.js
```

```
--- Bug 1: parsing a well-formed Info.plist ---
FAILED: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.

--- Bug 2: parsing an .entitlements file with a leading newline ---
FAILED: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.
```

Both blocks fail identically because Bug 1's error is thrown before the parser
ever reaches Bug 2's content.

Patching only the mimeType argument in `node_modules/@expo/plist/build/parse.js`:

```diff
- const doc = new xmldom_1.DOMParser({ errorHandler() { } }).parseFromString(xml);
+ const doc = new xmldom_1.DOMParser({ errorHandler() { } }).parseFromString(xml, 'text/xml');
```

...and re-running `node repro.js` gives:

```
--- Bug 1: parsing a well-formed Info.plist ---
[Object: null prototype] { CFBundleName: 'example' }

--- Bug 2: parsing an .entitlements file with a leading newline ---
FAILED: processing instruction at position 1 is an xml declaration which is only at the start of the document
```

Bug 1 resolves; Bug 2 surfaces as a second, independent defect requiring `.trim()`.

## Proposed fix

In `packages/@expo/plist/src/parse.ts`:

```diff
- const doc = new DOMParser({ errorHandler() {} }).parseFromString(xml);
+ const doc = new DOMParser({ errorHandler() {} }).parseFromString(xml.trim(), 'text/xml');
```

- `'text/xml'` fixes Bug 1.
- `.trim()` fixes Bug 2 — safe, since well-formed XML has no meaningful
  leading/trailing whitespace to preserve.
- `errorHandler` is deliberately left unchanged — see "Investigating a third
  claim" below.

And in `packages/@expo/plist/package.json`, widen the dependency range so
`0.9.x` consumers aren't broken while `0.8.x` consumers keep working:

```diff
- "@xmldom/xmldom": "^0.8.8"
+ "@xmldom/xmldom": "^0.8.8 || ^0.9.0"
```

## Investigating a third claim: is `errorHandler` silently broken by the `onError` rename?

It was suggested that `@xmldom/xmldom@0.9.x` renamed the `errorHandler`
constructor option to `onError`, silently dropping `@expo/plist`'s
`errorHandler() {}` (used to suppress non-fatal warnings from being printed
to stderr), and that the fix should also switch to `onError() {}`.

Testing this directly against `@xmldom/xmldom@0.9.11`'s source
(`lib/dom-parser.js:153`) shows a backward-compat shim:

```js
this.onError = options.onError || options.errorHandler;
```

When `errorHandler` is passed as a *function* — which is exactly how
`@expo/plist` calls it (`{ errorHandler() {} }`) — it is still wired up
correctly under 0.9.x. Confirmed with `@xmldom/xmldom@0.9.11`:

```js
const { DOMParser } = require('@xmldom/xmldom');
const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<a>1</a>';
// exact @expo/plist call shape — no stderr output, suppression still works
new DOMParser({ errorHandler() {} }).parseFromString(xml, 'text/xml');
```

More importantly, switching to `onError` (as suggested) would **regress
0.8.x support**. Tested directly against `@xmldom/xmldom@0.8.10`:

| Handler passed | Warning suppressed under 0.8.x? |
|---|---|
| `errorHandler() {}` | Yes |
| `onError() {}` | **No** — `[xmldom warning] ...` still printed to stderr |

`0.8.x` never wired up `onError` at all — only `errorHandler` suppresses
console output there. Since `@expo/plist` needs to keep supporting both
`^0.8.8` and `^0.9.0` (see the widened range above), switching to `onError`
would silently reintroduce stderr noise for every project still resolving
`0.8.x`.

**Conclusion:** no third bug. `errorHandler() {}` should stay exactly as-is
— it already works correctly across both version ranges without
modification.

## Environment

```
expo-env-info 2.1.0 environment info:
    System:
      OS: macOS 26.5.2
      Shell: 5.9 - /bin/zsh
    Binaries:
      Node: 20.14.0 - /Users/pro/.local/share/mise/installs/node/20/bin/node
      Yarn: 1.22.22 - /opt/homebrew/bin/yarn
      npm: 10.7.0 - /Users/pro/.local/share/mise/installs/node/20/bin/npm
      Watchman: 2026.05.11.00 - /opt/homebrew/bin/watchman
    Managers:
      CocoaPods: 1.16.2 - /opt/homebrew/bin/pod
    SDKs:
      iOS SDK:
        Platforms: DriverKit 25.5, iOS 26.5, macOS 26.5, tvOS 26.5, visionOS 26.5, watchOS 26.5
    IDEs:
      Android Studio: 2026.1 AI-261.26222.65.2613.15948027
      Xcode: 26.6/17F113 - /usr/bin/xcodebuild
    npmPackages:
      expo: ~57.0.14 => 57.0.14
      react: 19.2.3 => 19.2.3
      react-native: 0.86.2 => 0.86.2
    Expo Workflow: managed
```

## Expo Doctor Diagnostics

```
Running 21 checks on your project...
21/21 checks passed. No issues detected!
```
