# Visitor sources

The app counts visits to the public pages per day and source, so a maintainer can see where traffic comes from. [Deployment](../deployment.md#reading-visits) says how to tag a link and read the report.

The counts are not connected to users. Sign-ups and purchases carry no source, because linking one to an account would make it personal data, and passing it to sign-up would need a script in the browser.

## Consent

The Danish cookie order ([BEK 1148/2011](https://www.retsinformation.dk/eli/lta/2011/1148), § 3) requires consent to store information on a visitor's device or to access information stored there, whatever the technique and whether or not the information is personal data. Its only exemptions are transmission and what the requested service needs. The [2025 guidance](https://digst.dk/media/oy1btb02/brug-af-cookies-og-lignende-teknologier-vejledning.pdf) from the Agency for Digital Government and the Data Protection Agency names visitor statistics as needing consent when they use such techniques. It doesn't mention counting from the page request alone.

[EDPB Guidelines 2/2023](https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf) read the underlying Article 5(3) broadly. Paragraphs 49 to 51 put links tagged to show where traffic came from in scope, and paragraph 43 says that collecting information from HTTP headers can be. On that reading, counting by link tag needs consent. No decision found applies it to totals without an identifier. An EU proposal would exempt a site's own audience measurement, but it wasn't law in December 2026. Check its status, and ask counsel, before relying on this page.

The design keeps the exposure small: the server reads only what the browser sends with the page request, and keeps only a total. Don't add an identifier, a script that reports visits, or browser storage without revisiting this.

## Why our own counts

Vercel Web Analytics needs its paid Plus add-on for UTM tags and loads a script in the visitor's browser.

## What counts as a visit

[`proxy.ts`](../../proxy.ts) counts after responding, so public pages stay static. A visit is a document load of a public page from outside the app by someone who isn't signed in. It is not a unique visitor. Bots are filtered by user agent and by the `Sec-Fetch` headers. A bot that drives a real browser still counts, so read visits as an upper bound.
