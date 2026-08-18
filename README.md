# `@expo/plist` breaks under `@xmldom/xmldom@0.9.x`

Minimal reproduction for an `expo/expo` issue: `@expo/plist` (still `0.8.1`, the
latest published version as of this writing) has never been adapted for
`@xmldom/xmldom@0.9.x`'s breaking changes.

Two independent bugs surface once `@xmldom/xmldom` resolves to `0.9.x`, both
inside `@expo/plist`'s `parse()` (used by `expo prebuild`'s iOS base-mods to
read `Info.plist` and `*.entitlements`):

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
| Node | `v24.13.1` | |
| npm | `11.8.0` | |

## Setup

```bash
git clone https://github.com/arthurdbpt/expo-plist-xmldom-0.9-repro
cd expo-plist-xmldom-0.9-repro
npm install
node repro.js
```

`package.json` forces the `0.9.x` resolution the same way a real project
would to pick up the xmldom security fix:

```json
"overrides": {
  "@xmldom/xmldom": "0.9.11"
}
```

Without this override, `@expo/plist`'s declared range (`^0.8.8`) resolves to
`0.8.x` and everything works — this override is the trigger condition.

## `repro.js`

```js
const { parse } = require('@expo/plist').default;

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>example</string>
</dict>
</plist>
`;

const entitlements = `
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.developer.associated-domains</key>
	<array>
		<string>applinks:example.com</string>
	</array>
</dict>
</plist>
`;

console.log('--- Bug 1: parsing a well-formed Info.plist ---');
try {
  console.log(parse(infoPlist));
} catch (e) {
  console.error('FAILED:', e.message);
}

console.log('\n--- Bug 2: parsing an .entitlements file with a leading newline ---');
try {
  console.log(parse(entitlements));
} catch (e) {
  console.error('FAILED:', e.message);
}
```

## Actual output (unpatched — reflects the real-world failure)

```
--- Bug 1: parsing a well-formed Info.plist ---
FAILED: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.

--- Bug 2: parsing an .entitlements file with a leading newline ---
FAILED: DOMParser.parseFromString: the provided mimeType "undefined" is not valid.
```

Both blocks fail identically because Bug 1's error is thrown before the parser
ever reaches Bug 2's content — the two bugs share the same `parseFromString`
call, so Bug 1 masks Bug 2 entirely in an unpatched install.

## Isolating Bug 2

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

And in `packages/@expo/plist/package.json`, widen the dependency range so
`0.9.x` consumers aren't broken while `0.8.x` consumers keep working:

```diff
- "@xmldom/xmldom": "^0.8.8"
+ "@xmldom/xmldom": "^0.8.8 || ^0.9.0"
```
