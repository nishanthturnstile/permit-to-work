import { useEffect, useRef, type ReactNode } from "react";
import type { SetupState } from "./setup-status";

type LicenseStatus = NonNullable<SetupState["license"]>["status"];

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [title]);
  return (
    <section className="setup-task" aria-labelledby="setup-title">
      <h1 id="setup-title" ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </section>
  );
}

export const licenseMessages: Record<LicenseStatus, string> = {
  active: "License active",
  expired: "The license has expired. Contact plant IT.",
  future: "The license term has not started.",
  "clock-untrusted": "Ask plant IT to check the server clock before continuing.",
  "not-installed": "No license has been installed.",
};

export function Term({
  license,
  verified = true,
}: {
  license: SetupState["license"];
  verified?: boolean;
}) {
  if (!license?.startsAt || !license.endsAt) return null;
  const utc = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <dl className="setup-term" data-active={verified && license.status === "active"}>
      <dt>{verified ? licenseMessages[license.status] : "License status unverified"}</dt>
      <dd>
        <span>
          From <time dateTime={license.startsAt}>{utc.format(new Date(license.startsAt))} UTC</time>
        </span>
        <span>
          Until <time dateTime={license.endsAt}>{utc.format(new Date(license.endsAt))} UTC</time>
        </span>
      </dd>
    </dl>
  );
}
