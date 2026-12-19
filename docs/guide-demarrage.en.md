# Getting started guide

Version française : [guide-demarrage.md](guide-demarrage.md)

This guide describes what Lumiraw can do today, and only that. Limits are stated at each step. Lumiraw processes pages you have
the right to process (official platforms, publishers, authors, your own pages); it never publishes or hosts any page.

Prices are not set yet: wherever a price appears, it reads "Price to come" (« Prix à venir »).

## 1. Install the extension

The extension works on Chrome, Brave, Edge and Opera (Manifest V3). It is not published on the stores yet: the buttons on the
Download page read "Coming soon" (« Bientôt disponible »).

1. Get the extension zip from the site's Download page (or build it: `npm run build -w @manga/extension`, folder
   `apps/extension/dist`). Unzip it.
2. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`, `opera://extensions`).
3. Turn on **developer mode**, click "Load unpacked" and pick the unzipped folder.
4. Pin the extension icon so the popup is easy to open.

The site's Download page walks through these steps one by one, with screenshots of `chrome://extensions` and buttons that copy
the addresses. The screenshots are regenerated with `node apps/site/scripts/install-screenshots.mjs` (extension built first).

Only Chromium is tested automatically; Brave, Edge and Opera have not been checked by hand.

**Interface language.** Popup → *Settings* → "Interface language" (« Langue de l'interface »): Automatic (browser language),
Français or English. It applies to the popup, the editor, the messages shown on the page and the right-click menu. The mobile app
has the same selector; the website stays in French for now.

## 2. Create an account and sign in

1. On the site, "Account" page (« Compte »): the **sign-up** form (email address, password of at least 10 characters, a box to
   accept the terms of use and the privacy policy; both are in French).
2. In the extension popup, sign in with the same email and password. The popup shows your **quota**: pages left, plan and credits.
3. Outside local development, the API URL is set under *Settings* (`https` required, except `localhost`); the browser asks for
   permission to reach that host.
4. Paste your **Anthropic key** (`sk-ant-…`, created at https://platform.claude.com/settings/keys) under "My Anthropic key". It
   stays in the browser (`chrome.storage.local`) and travels with each translation in the `X-Anthropic-Key` header; the server
   uses it for that call only, without storing or logging it. Pages translated with your own key do not count against the
   quota: Anthropic bills you directly. In production, with neither a user key nor a server key, translation is refused (400
   `ANTHROPIC_KEY_REQUIRED`).

The free plan gives 10 pages a month; the monthly and annual plans 300 pages a month; credit packs (50, 200 or 1,000 pages) add
to the quota. Payment is not open yet: the buttons are disabled and say "Price to come". There is no lifetime purchase that
would include unlimited translations.

**Target language.** In the popup (or on the Account page), pick the target language. French and English are the optimal
quality; 50+ other languages are in **beta**, and a warning appears when you pick one. The choice is saved on your account.

## 3. Translate a page

Three ways to start a translation on a web page:

- **Right-click** an image, then "Translate this image";
- **Popup** → "Select an image on the page": hover then click, or use the arrow keys / Tab then Enter. Escape cancels;
- **Popup** → "Translate the whole page": every image already loaded, two at a time, then **watching**: images that load later
  (while scrolling) are translated as they come, without translating again those already done. The panel at the bottom right
  shows progress; "Stop watching" ends it, "Close" puts it away (it comes back when there is something new).

The translation appears **overlaid** on the image: the original text is erased inside the bubble shape and the translation is
lettered in. The toolbar is folded into a small "文" button in the image corner, which spins while translating: a click opens
it (progress, hide or show the layer, editor mode, close). If the site unloads an image when you scroll away, its translation is
hidden with it and comes back with the image. The page itself is never modified. The translated text stays readable by screen readers.

**Image the site refuses to share** ("access denied by the site" in older versions): Lumiraw first waits for the image to load,
then, if the site forbids reading the image again, reads it **from the screen**, like a screenshot: the page scrolls for a moment
during the reading, then goes back to where it was. Keep the tab in front meanwhile.

A page already translated is kept in your browser's **local cache** (texts and positions, never images): translating it again
uses nothing. *Settings* → "Clear cache" empties it.

Lumiraw reads Japanese (including vertical), Korean, Chinese and English. Results depend on image quality; dense screentones,
sound effects and handwriting remain hard cases.

## 4. Series memory

Series memory keeps characters, how they speak (informal or formal address), a glossary and recurring expressions, and reuses
them in every translation. A locked glossary term is rendered the same way from one chapter to the next; on our 3-chapter test the
term stayed constant (recorded results on a demo page, not a promise about your own works).

- In the popup, the "Series (series memory)" selector chooses the series applied to the next translations.
- **Creating** series and editing their glossary and character sheets is currently done through the API (see the README, "Mémoire
  de série" section and the `/series` routes); there is no dedicated screen in the extension or on the site yet.

## 5. Editor and review workflow

After a translation, the **Editor mode** button on the overlay opens a tab with the localized page and the list of bubbles.

- Each bubble shows the original text and the editable translated text, a status and a "Validate" button. The text is re-lettered
  immediately; if it does not fit in the bubble, a "Text too long" message says so.
- Font size per bubble (0 = automatic), bubble position and size through numeric fields.
- Undo / Redo (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z), "Restore original translation".
- Keyboard shortcuts: next / previous bubble, edit, validate and move to the next, leave the field; the "?" button shows the
  help. Full keyboard navigation.
- **Export as PNG**: an image at the original's dimensions, downloaded by the browser.
- Your corrections are kept locally in the browser (the editor alone never sends them to the server).

**Translator → proofreader workflow.** A series is shared with other accounts as *translator* or *proofreader* (invitation by
email, through the API). In the editor, the "Workflow" panel links the page to a series, chapter and page number, saves or
reloads the server text, then:

| Status | Who acts |
|---|---|
| Draft | the translator saves and **submits for review** |
| In review | the proofreader comments, **requests changes** (comment required) or **approves** |
| Changes requested | the translator fixes and resubmits |
| Approved | page locked |

The history (who changed what, when, with comments) can be read and can be neither edited nor deleted. Limits: linking to the
series is manual, and there is no email notification for invitations.

## 6. Reading direction

Bubble order feeds the translation context and the numbering in the editor. Popup → "Reading direction":

| Setting | Order |
|---|---|
| Auto (default) | by language read and format: vertical strip top to bottom, Japanese right to left, other languages left to right |
| Manga ← | right to left |
| Webtoon ↓ | top to bottom |
| Comics → | left to right |

An explicit setting is never overridden. Details in [formats.md](formats.md) (French).

## 7. Webtoons and vertical strips

An image much taller than wide (height / width > 2.5) is **cut into overlapping slices**, sent in order so each slice benefits
from the context of the previous one, then stitched back with duplicates removed. Each slice counts as **one quota page**
(provisional counting): a 6-slice strip costs 6 pages, 12 slices at most. A failed slice is refunded. A slice already in the
cache costs nothing.

**Episode cut into stacked images** (official webtoon sites: a series of images around 690×1280, loaded while scrolling): Lumiraw
recognises images placed edge to edge and **stitches them in batches of up to 4**, with a piece of the neighbouring image as
context. A bubble across two images is therefore read whole; "Select an image" picks the whole batch, and the translation covers
the whole batch (a single toolbar, in its corner). The pieces of a batch are translated three at a time, and batches on screen
go first. Lines written without a bubble, next to a character, are translated too.

## 8. Mobile app (PWA)

A prototype installable web app (`apps/mobile`): sign in with the same account, pick an image from the gallery or take a photo,
send it, see the overlaid translation, with the same quotas as the extension. The notice "only images you have the right to
process" shows before sending. Prototype limits: no PNG export, no target-language choice in the app (do it on
the account), no store publication. An interface language selector (Automatic, Français, English) is available.

**Open a file you own**: "Open a file (CBZ, PDF, images)", or drag and drop. Open files you own or have the right to process.
Formats: CBZ/ZIP, PDF, images (several at once). The file is read on your device; only the page you translate is sent (same quota
as an image). Limits: 300 pages and 500 MB per file. CBR/RAR are not supported: convert them to CBZ. The reader offers a page list,
"Translate this page", "Translate all" (can be stopped, halts when the quota runs out) and the reading direction (manga, western,
webtoon).

**Series memory on mobile**: below the image buttons, and in the reader, the "Series (series memory)" selector lists your account's
series; you can create one by name. The chapter number is optional: pages of one chapter provide context to each other. The series and
chapter are remembered **per file name** on the device (local storage, nothing else) and sent with every translation, as in the
extension, so the glossary and characters are applied. The "Series memory" panel shows the glossary (in the account's target language)
and the characters, read-only. If your role allows it (owner or translator) you can add or delete a glossary term from the phone;
character sheets are edited through the API (no dedicated screen yet). An expired session or an exhausted quota shows up as it does for
an image.

**Webtoon (continuous scroll)**: with the "Webtoon (vertical)" reading direction, all pages are stacked in one scrolling column. Pages
are decoded (or, for a PDF, rendered) only when they come near the screen and are released when they move away, which caps memory. The
translation is overlaid on every translated page, "Translate all" works in this mode, and the "Page n of N" indicator follows the scroll.
Space, Page Down and Page Up scroll one screen. Manga and western modes stay page by page.

## 9. Your data

On the Account page: **Export my data** (JSON) and **Delete my account**. See the [FAQ](faq.en.md).
