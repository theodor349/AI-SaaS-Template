---
title: Privacy Policy
description: How {{COMPANY_NAME}} collects, uses, and protects personal data in {{APP_NAME}}.
version: 2
effective: 2026-12-25
---

This policy explains how we process personal data when you use {{APP_NAME}} at {{APP_URL}}. We follow the EU General Data Protection Regulation (GDPR) and the Danish Data Protection Act (databeskyttelsesloven).

## Who is responsible

{{COMPANY_NAME}} (CVR {{COMPANY_CVR}}), {{COMPANY_ADDRESS}}, is the data controller. Contact us at [{{SUPPORT_EMAIL}}](mailto:{{SUPPORT_EMAIL}}) about anything in this policy.

## What we process and why

| Data | Why we use it | Legal basis |
| --- | --- | --- |
{{#if BILLING}}
| Your email address, name, sign-in method, and sessions | To create your account, keep you signed in, and email you receipts, such as for a withdrawal | Contract (GDPR art. 6(1)(b)) |
| What you create in {{APP_NAME}}, your display name, and your plan | To provide the service | Contract (art. 6(1)(b)) |
| Your orders, subscription status, and withdrawals | To give you the plan you paid for, handle withdrawals and refunds, and answer billing questions | Contract (art. 6(1)(b)) and our bookkeeping duties (art. 6(1)(c)) |
{{/if}}
{{#unless BILLING}}
| Your email address, name, sign-in method, and sessions | To create your account and keep you signed in | Contract (GDPR art. 6(1)(b)) |
| What you create in {{APP_NAME}} and your display name | To provide the service | Contract (art. 6(1)(b)) |
{{/unless}}
| The site or link that brought you to us when you signed up, such as `reddit.com` | To see which posts and sites bring us {{#if BILLING}}customers{{/if}}{{#unless BILLING}}users{{/unless}} | Our legitimate interest in knowing where our marketing works (art. 6(1)(f)) |
| Your IP address, browser details, request logs, and server error reports | To keep the service secure and working and to fix errors | Our legitimate interest in a secure, reliable service (art. 6(1)(f)) |
{{#if ANALYTICS}}
| Error and performance data from your browser | To find and fix problems in the app | Your consent (art. 6(1)(a)), which you can withdraw at any time |
{{/if}}

We only load analytics tools in your browser if you consent to it; see the [Cookie Policy](/cookies). We also count visits without them, as described below. We don't sell your data, use it for advertising, or make automated decisions about you that have legal or similarly significant effects.

## Counting visits

When you open one of our public pages, our server adds one to that day's total for the site or link you came from. It takes this from the page request: a short tag in the link, such as `?ref=reddit`, or otherwise the name of the site that linked to us. We don't store the full address of that site, your IP address, your browser details, or any ID for you with the count, and we set no cookie for it. The totals hold nothing that identifies you.

If you create an account, the page you signed up from sends us the same tag or site name, and we save it with your account{{#if BILLING}} so that we can also count first purchases by source{{/if}}. It is in the copy of your data you can download, and we erase it with your account. The daily totals stay.

{{#if BILLING}}
## Payments

Polar Software, Inc. sells our plans as merchant of record. Polar collects your payment details, billing address, and tax information, handles the payment, invoice, and VAT, and is responsible for that data under its own [privacy policy](https://polar.sh/legal/privacy-policy). We receive your order and subscription details from Polar, but never your full card details.

{{/if}}
## Who we share data with

We use these providers to run {{APP_NAME}}. They process data on our behalf{{#if BILLING}}, except Polar, which also acts on its own behalf as merchant of record{{/if}}:

{{block:subprocessors}}

These providers are companies based in the United States. The table shows where each one stores your data. They may access data stored in the EU from the United States, so your data may be transferred outside the EU. The table shows the safeguard for each transfer. Ask us for a copy of the safeguards. We also share data with authorities when the law requires it, and with our accountant and legal advisers, who are bound by confidentiality.

## How long we keep it

- **Your account and application data:** for as long as you have an account. When you delete your account on the Account page, you have 7 days to change your mind. After that, we erase your profile and application data{{#if BILLING}}, delete your sign-in account at Clerk, and delete your customer record at Polar, which removes your name, email, and billing address from it{{/if}}{{#unless BILLING}} and delete your sign-in account at Clerk{{/unless}}. We keep a record without your name or email that the account was deleted, so that delayed messages from our providers can't recreate it.
{{#if BILLING}}
- **Billing records:** Polar keeps its own payment and tax records as merchant of record, including your orders and invoices after you delete your account. We keep our accounting records for 5 years after the end of the financial year, as the Danish Bookkeeping Act (bogføringsloven) requires.
{{/if}}
- **Logs and error reports:** for a limited time, normally no more than 90 days.

## Your rights

You have the right to a copy of your data, also in a portable format, and to have it corrected, erased, or restricted. You can object to processing based on our legitimate interests, and withdraw consent at any time without affecting earlier processing. On the Account page you can download a copy of your data, change your display name, and delete your account yourself. For anything else, email [{{SUPPORT_EMAIL}}](mailto:{{SUPPORT_EMAIL}}). We answer within one month.

You can complain to the Danish Data Protection Agency: Datatilsynet, Carl Jacobsens Vej 35, 2500 Valby, [datatilsynet.dk](https://www.datatilsynet.dk).

## Children

{{APP_NAME}} isn't meant for children under 13, the age at which Danish law lets children consent to online services. If you think a child under 13 has given us personal data, contact us and we'll delete it.

## Security

Data is encrypted in transit and at rest by our providers, and access to it is limited to what's needed to run the service.

## Changes

When we change this policy in a way that matters to you, we publish a new version and ask you to read it the next time you use {{APP_NAME}}. The version and effective date are at the top of this page.
