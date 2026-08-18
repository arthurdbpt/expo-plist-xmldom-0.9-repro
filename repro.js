const { parse } = require('@expo/plist').default;

//  Bug 1 and Bug 2 share the same parseFromString() call, so Bug 1's
// TypeError (missing mimeType) masks Bug 2 entirely — both blocks below
// fail with the same "mimeType ... is not valid" error on a fresh install.
//
// To see Bug 2 in isolation, patch node_modules/@expo/plist/build/parse.js:
//   - parseFromString(xml)
//   + parseFromString(xml, 'text/xml')
// Re-run: Bug 1 block succeeds, Bug 2 block now fails on its own with:
//   ParseError: ... processing instruction at position 1 is an xml
//   declaration which is only at the start of the document

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleName</key>
\t<string>example</string>
</dict>
</plist>
`;

const entitlements = `\n<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>com.apple.developer.associated-domains</key>
\t<array>
\t\t<string>applinks:example.com</string>
\t</array>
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