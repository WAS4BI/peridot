# Permission justifications (draft, for the Web Store "Privacy practices" tab)

**tabs**
The popup lists every tab that is playing sound, across windows, with its title and icon, and
lets the user jump to it. Reading other tabs' titles and icons needs this permission. Nothing
is stored or sent.

**storage**
Keeps the volume the user set for each open tab in chrome.storage.session (memory only), so a
tab keeps its volume across reloads. Entries are removed when the tab closes. chrome.storage.local
keeps the user's settings and the sites they chose to remember (site name and volume), on their
computer only, until they remove them on the settings page.

**favicon**
Shows each site's icon next to its tab in the popup. The icons are read from Chrome's own cache,
so the popup doesn't contact any site. Nothing is stored or sent.

**scripting**
Adds Peridot's own volume script to tabs that were already open when Peridot is installed or
updated, so their volume works right away without a reload. It only runs the files packaged with
Peridot, never code from the network, and doesn't read anything from the page.

**Host permissions / content scripts on all URLs (`<all_urls>`)**
The volume has to be applied to whatever page the user plays sound on, including frames, from
the moment the page starts, and to tabs that were already open when Peridot was installed or updated. A script in the page scales its audio and video elements and Web
Audio output by the tab's volume. It doesn't read page text, form data or browsing history and
makes no network requests.

**Remote code:** none. All code ships in the package.

## Data usage answers

- Collects user data: **No** (none of: personally identifiable info, health, financial,
  authentication, personal communications, location, web history, user activity, website content).
- Sold or transferred to third parties: No.
- Used for purposes unrelated to the single purpose: No.
- Used for creditworthiness or lending: No.
