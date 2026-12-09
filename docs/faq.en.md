# FAQ

Version française : [faq.md](faq.md)

## Quotas and costs

**How many pages can I translate?**
The free plan gives 10 pages a month, the monthly and annual plans 300 pages a month. Credit packs (50, 200 or 1,000 pages) add
to the quota, with no per-period expiry. Your remaining quota shows in the extension popup, on the Account page and in the mobile
app.

**How much does it cost?**
Prices are not set yet: the site shows "Price to come" and payment is not open. We would rather say so than announce a figure
that will change.

**Why is there no lifetime purchase with unlimited translations?**
Every translated page calls an AI and has a real cost. We therefore offer no "lifetime" formula that includes unlimited
translations.

**What does a page cost to process?**
Order of magnitude measured in our trials (synthetic pages, see [costs.md](costs.md), in French): about EUR 0.006 per page with
the recommended model, about 10 times less with a lighter model whose character-voice consistency is a bit weaker. These are
internal cost measurements, not prices.

**Does a webtoon strip use more?**
Yes: it is cut into slices and each slice counts as one page (provisional counting). A 6-slice strip costs 6 pages, 12 slices at
most. A failed slice is refunded, a cached slice costs nothing. The mobile app announces the count before sending.

**What happens when the quota runs out?**
Translations are refused (the block is tested server-side). Bubbles already translated stay displayed and nothing more is
counted.

## Privacy and GDPR

**What data is collected?**
Email address, password (stored only hashed), version of the terms accepted, plan, quota used and the processing cost log. Details
are in the site's privacy policy (in French). It is marked "To be legally validated" and some points, such as how long sent pages
are retained, are still to be confirmed.

**Are my pages used to train a model?**
No: never without your explicit agreement.

**What does my browser keep?**
A local cache of results (bubble texts and positions, an image fingerprint, never the image) and your editor corrections. The
cache sends nothing to our servers. "Clear cache" (Settings) and signing out erase them.

**Can I get or delete my data?**
Yes, on the Account page: "Export my data" (JSON file) and "Delete my account" (password confirmation). In series shared with
others, your history events remain but your name is anonymized. Your payment customer record, once payment exists, is kept for
legal obligations (see the privacy policy).

**Does the extension contain my credentials or AI keys?**
AI keys, quotas and billing stay server-side; the extension contains no secret. The sign-in token is kept in the browser session
and disappears when it closes.

## Formats and languages

**Which formats are supported?**
Japanese manga (black and white, horizontal or vertical text), Korean manhwa and webtoons (vertical strips, cut into slices),
Chinese manhua, Western comics. Details in [formats.md](formats.md) (French).

**Which languages?**
Reading (OCR): Japanese, Korean, Chinese, English. Translation: 76 target languages. French and English are optimal quality;
the others are in **beta** (a warning is shown). Lettering stays horizontal, including for Japanese and Chinese targets: vertical
lettering is not done.

**In which direction are bubbles read?**
"Reading direction" setting: Auto, Manga ←, Webtoon ↓, Comics →. See the [guide](guide-demarrage.en.md).

**Is the interface available in English?**
The extension (popup, editor, messages) and the mobile app are: "Interface language" setting (Automatic, Français, English). The
website and legal texts are in French for now.

**Is quality guaranteed?**
No. Our trials use clean, rights-free test pages; they do not represent real pages (dense screentones, sound effects,
handwriting). Translation quality has not been systematically evaluated.

## Why we never host pages

**Does Lumiraw host or distribute manga?**
Never. The service processes the image you send it, for you, and shows the result in your browser. It does not publish, make
public, store for others or distribute any page, image or scan.

**Why?**
Because Lumiraw is a tool, not a library. It targets legal content: official platforms, publishers, independent authors, your own
pages or pages you have the right to process. You are responsible for having the necessary rights (see the terms). The code, the
extension's permissions and the marketing do not target any scan site.

## Troubleshooting

**"Coming soon" on the download buttons.**
The extension is not on the stores yet; install it from the zip (see the [guide](guide-demarrage.en.md)).

**Payment is disabled.**
Expected: it is not open yet.
