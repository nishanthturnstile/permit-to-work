import { StepActions } from "./onboarding-navigation";
import {
  acceptCompanyHandoff,
  cancelCompanyHandoff,
  offerCompanyHandoff,
  readCompanyReview,
  readHandoffInvitation,
  type ReadCompanyReview200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";

type ReviewProps = { openStep: (step: string) => void; reachable: boolean };
const key = ["company", "review"] as const;
const displayTime = (time: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(time),
  );

async function loadReview() {
  const response = await readCompanyReview();
  if (response.status !== 200) throw new Error(response.data.title);
  return response.data;
}

export function CompanyReview({ openStep, reachable }: ReviewProps) {
  const query = useQuery({ queryKey: key, queryFn: loadReview, refetchInterval: 15000 });
  const client = useQueryClient();
  const [recipientId, setRecipientId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const data = query.data;
  const offer = data?.offer;
  const candidate = data?.candidates.find((person) => person.id === recipientId);

  async function manage(action: "offer" | "cancel") {
    if (busy || !reachable) return;
    setBusy(true);
    setError("");
    try {
      if (action === "offer" && candidate) {
        const response = await offerCompanyHandoff({ recipientId: candidate.id });
        if (response.status === 200) {
          const updated = response.data;
          client.setQueryData<ReadCompanyReview200>(
            key,
            (current) => current && { ...current, offer: updated },
          );
        } else setError(response.data.title);
      }
      if (action === "cancel" && offer) {
        const response = await cancelCompanyHandoff({ id: offer.id });
        if (response.status === 200) {
          client.setQueryData<ReadCompanyReview200>(
            key,
            (current) => current && { ...current, offer: null },
          );
          setRecipientId("");
        } else setError(response.data.title);
      }
      await client.invalidateQueries({ queryKey: key });
    } catch {
      setError("The change could not be confirmed. Refresh the handoff status before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="setup-content">
        <section className="setup-task org-task">
          <h1 ref={heading} tabIndex={-1}>
            Review and handoff
          </h1>
          {data && (
            <p className="setup-intro">
              {data.companyName} · {data.checks.filter((check) => check.ready).length} of{" "}
              {data.checks.length} checks ready
            </p>
          )}
          {query.error && (
            <>
              <Message kind="error">{query.error.message}</Message>
              <Button
                className="justify-self-start"
                variant="outline"
                onClick={() => void query.refetch()}
              >
                Refresh review
              </Button>
            </>
          )}
          {!data && !query.error && <p role="status">Loading the setup review…</p>}
          {data && (
            <>
              <section className="grid gap-3" aria-labelledby="setup-review-checks">
                <h2 className="area-heading" id="setup-review-checks">
                  Setup checklist
                </h2>
                <ul className="divide-y divide-border border-y border-border">
                  {data.checks.map((check) => (
                    <li key={check.step} className="review-row">
                      {check.ready ? (
                        <Check size={18} className="shrink-0 text-success" aria-label="Ready" />
                      ) : (
                        <CircleAlert
                          size={18}
                          className="shrink-0 text-primary"
                          aria-label="Needs attention"
                        />
                      )}
                      <div className="review-detail">
                        <strong>{check.label}</strong>
                        <p className="text-sm text-muted-foreground">{check.detail}</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={"Open " + check.label}
                        disabled={busy}
                        onClick={() => openStep(check.step)}
                      >
                        Open <ArrowRight />
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
              {data.areas.length > 0 && (
                <section className="grid gap-3" aria-labelledby="setup-review-coverage">
                  <h2 className="area-heading" id="setup-review-coverage">
                    Approval coverage
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Resolve coverage gaps before enabling live permit work for an area.
                  </p>
                  <ul className="divide-y divide-border border-y border-border">
                    {data.areas.map((area) => (
                      <li className="grid gap-1 py-2.5" key={area.id}>
                        <strong>
                          {area.plant} / {area.name}
                        </strong>
                        <p className="text-sm text-muted-foreground">
                          {area.owner.name
                            ? "Owner · " +
                              area.owner.name +
                              (area.owner.covered ? " · Covered" : " · Assignment needed")
                            : "Owner · Unassigned"}
                        </p>
                        {area.secondApprover.name && (
                          <p className="text-sm text-muted-foreground">
                            Second approver · {area.secondApprover.name} ·{" "}
                            {area.secondApprover.covered ? "Covered" : "Assignment needed"}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                  <Button
                    className="justify-self-start"
                    variant="outline"
                    disabled={busy}
                    onClick={() => openStep("assignments")}
                  >
                    Review area assignments
                  </Button>
                </section>
              )}
            </>
          )}
        </section>
      </div>
      {data && (
        <aside className="onboarding-context org-panel" aria-label="Handoff status">
          <section className="grid gap-4">
            <h2>Administration transfer</h2>
            {error && <Message kind="error">{error}</Message>}
            {offer?.acceptedAt ? (
              <>
                <Message kind="success">Handoff complete.</Message>
                <div>
                  <strong>{offer.recipient.name}</strong>
                  <p className="text-sm text-muted-foreground">{offer.recipient.email}</p>
                </div>
                <p className="text-sm">Accepted {displayTime(offer.acceptedAt)}.</p>
                <div className="onboarding-next">
                  <h2>Next configuration</h2>
                  <p>Set up permit procedures and complete plant commissioning before live use.</p>
                </div>
              </>
            ) : offer ? (
              <>
                <Message kind="info">Waiting for the client administrator to accept.</Message>
                <div>
                  <strong>{offer.recipient.name}</strong>
                  <p className="text-sm text-muted-foreground">{offer.recipient.email}</p>
                </div>
                <p>
                  {offer.recipient.activated
                    ? "Ask them to sign in here and verify their authenticator to see the handoff."
                    : "Create their account setup link in Users. They can accept the handoff after setting up their account and authenticator."}
                </p>
              </>
            ) : (
              data.provider && (
                <>
                  {!data.ready && (
                    <Message kind="info">
                      Complete the required checklist items to prepare the handoff.
                    </Message>
                  )}
                  <label className="grid gap-2 font-semibold">
                    Client administrator
                    <NativeSelect
                      value={recipientId}
                      disabled={!reachable || busy || !data.candidates.length}
                      onChange={(event) => {
                        setRecipientId(event.target.value);
                        setError("");
                      }}
                    >
                      <option value="">Select a named user</option>
                      {data.candidates.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name} · {person.email}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <p>
                    The client administrator signs in and accepts the transfer. Your provider access
                    ends when they accept.
                  </p>
                </>
              )
            )}
          </section>
        </aside>
      )}
      <StepActions busy={busy}>
        {data?.provider &&
          !offer?.acceptedAt &&
          (offer ? (
            <Button
              variant="outline"
              disabled={!reachable || busy}
              onClick={() => void manage("cancel")}
            >
              Cancel handoff
            </Button>
          ) : (
            <Button
              pending={busy}
              busyLabel="Preparing…"
              disabled={!reachable || busy || !data.ready || !candidate}
              onClick={() => void manage("offer")}
            >
              Prepare handoff
            </Button>
          ))}
      </StepActions>
    </>
  );
}

export function AcceptHandoff({
  onAccepted,
  reachable,
}: {
  onAccepted: () => Promise<void>;
  reachable: boolean;
}) {
  const invitation = useQuery({
    queryKey: ["handoff-invitation"],
    gcTime: 0,
    queryFn: async () => {
      const response = await readHandoffInvitation();
      if (response.status !== 200) throw new Error(response.data.title);
      return response.data;
    },
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const data = invitation.data;

  async function accept() {
    if (!data || busy || !reachable) return;
    setBusy(true);
    setError("");
    try {
      const response = await acceptCompanyHandoff({ id: data.offer.id });
      if (response.status === 200) await onAccepted();
      else setError(response.data.title);
    } catch {
      setError(
        "Acceptance could not be confirmed. Retry or sign in again to see the current status.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="setup-task" aria-labelledby="client-handoff-title">
      <h1 ref={heading} tabIndex={-1} id="client-handoff-title">
        Accept company handoff
      </h1>
      {invitation.error && <Message kind="error">{invitation.error.message}</Message>}
      {!data && !invitation.error && <p role="status">Loading handoff…</p>}
      {data && (
        <>
          <p>
            You’ve been named the client administrator for <strong>{data.companyName}</strong>.
          </p>
          <p>
            When you accept, you take over company administration. The provider setup account loses
            access and its sessions end.
          </p>
          {error && <Message kind="error">{error}</Message>}
          <Button
            className="justify-self-start"
            pending={busy}
            busyLabel="Accepting…"
            disabled={busy || !reachable}
            onClick={() => void accept()}
          >
            Accept handoff
          </Button>
        </>
      )}
    </section>
  );
}
