# Visitor sources

The app counts visits, sign-ups and first purchases per day and source, so a maintainer can tell "nobody came" from "people came and nobody bought". [Deployment](../deployment.md#reading-visits-sign-ups-and-first-purchases) says how to tag a link and read the report.

## Consent

The Danish cookie order ([BEK 1148/2011](https://www.retsinformation.dk/eli/lta/2011/1148), § 3) requires consent to store information on a visitor's device or to access information stored there, whatever the technique. Its only exemptions are transmission and what the requested service needs. The [2025 guidance](https://digst.dk/media/oy1btb02/brug-af-cookies-og-lignende-teknologier-vejledning.pdf) from the Agency for Digital Government and the Data Protection Agency names visitor statistics as needing consent when they use such techniques. It doesn't mention counting from the page request alone.

[EDPB Guidelines 2/2023](https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf) read the underlying Article 5(3) broadly:

- Paragraphs 49 to 51 put links tagged to show where traffic came from in scope.
- Paragraph 43 says that collecting information from HTTP headers can be in scope.
- Paragraphs 33 and 53 put information that a script sends back in scope.

On that reading, counting by link tag and passing the source to sign-up need consent. No decision found applies it to totals without an identifier. An EU proposal would exempt a site's own audience measurement, but it wasn't law in December 2026. Check its status, and ask counsel, before relying on this page.

The design keeps the exposure small. Don't add an identifier, a script that reports visits, or browser storage without revisiting this.

## Why our own counts

Vercel Web Analytics needs a paid plan for custom events and its Plus add-on for UTM tags, loads a script in the visitor's browser, and can't join a purchase to a source, because Polar's webhook reports the purchase to Convex. One table covers all three numbers.

## How a source travels

[`proxy.ts`](../../proxy.ts) counts the visit after responding, so public pages stay static. For a sign-up, the browser keeps the address and referrer of the page load in memory, and the sign-up form passes the source as Clerk's `unsafeMetadata`, which survives the trip to Google and back. Convex reads it only when it creates the user, and a browser can put any value there, so it is validated again. The source is lost, and counted as `unknown`, when a new user creates the account from the sign-in dialog, whose button takes no metadata. A reload after the tag has left the address falls back to the referrer.

A purchase is the first order that charged money, on the day of the order. Totals hold no reference to a user and stay when an account is erased.

A visit is a document load of a public page from outside the app, not a unique visitor. Bots are filtered by user agent and by the `Sec-Fetch` headers. A browser that automates a real one still counts, so read visits as an upper bound.
