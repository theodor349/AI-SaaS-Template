import type { Metadata } from "next";
import { appConfig } from "@/app.config";
import { MisplacedSquare } from "./_components/misplaced-square";
import { StatusMessage, SupportEmailLink } from "./_components/status-message";
import { HomeLink } from "./_components/home-link";

// Next.js marks not-found responses noindex itself.
export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <StatusMessage
      illustration={<MisplacedSquare variant="missing" />}
      status="404 · Page not found"
      heading="We build just enough. This page wasn’t part of it."
      actions={<HomeLink />}
      help={<>If a link inside {appConfig.appName} brought you here, email <SupportEmailLink /> and we’ll fix it.</>}
    >
      The page you asked for doesn’t exist. The link may be out of date, or the address may have a typo.
      Your account and your data are safe.
    </StatusMessage>
  );
}
