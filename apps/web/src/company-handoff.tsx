import { companyReviewQuery } from "./company-queries";
import { StepActions } from "./onboarding-navigation";
import {
  acceptCompanyHandoff,
  cancelCompanyHandoff,
  createUserInvitation,
  offerCompanyHandoff,
  readHandoffInvitation,
  type ReadCompanyReview200,
} from "@ptw/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleAlert, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Message } from "@/components/message";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ReviewProps = {
  openStep: (step: string) => void;
  openArea: (plantId: string, areaId: string) => void;
  reachable: boolean;
};
type Recipient = ReadCompanyReview200["candidates"][number];

function accountStatus(person: Recipient, mfaRequired: boolean) {
  if (!person.activated) return "Account setup needed";
  if (!mfaRequired) return "Account active";
  return person.authenticatorReady ? "Authenticator set up" : "Authenticator setup needed";
}
const displayTime = (time: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(time),
  );

export function CompanyReview({ openStep, openArea, reachable }: ReviewProps) {
  const query = useQuery({
    ...companyReviewQuery,
    enabled: reachable,
  });
  const client = useQueryClient();
  const [recipientId, setRecipientId] = useState("");
  const [operation, setOperation] = useState<"offer" | "cancel" | "invite">();
  const [confirmation, setConfirmation] = useState<"offer" | "cancel">();
  const [invitation, setInvitation] = useState<{
    offerId: string;
    url: string;
    expiresAt: string;
  }>();
  const [notice, setNotice] = useState("");
  const busy = Boolean(operation);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const data = query.data;
  const offer = data?.offer;
  const candidate = data?.candidates.find((person) => person.id === recipientId);
  const setupLink =
    offer && invitation?.offerId === offer.id && !offer.recipient.activated
      ? invitation
      : undefined;
  const nextSetupItem = data?.checks.find((check) => !check.ready);
  const areaGaps =
    data?.areas.filter(
      (area) =>
        area.id !== area.plantId &&
        (!area.owner.covered || (area.secondApprover.name && !area.secondApprover.covered)),
    ).length ?? 0;

  async function createSetupLink() {
    if (busy || !reachable || !offer || offer.recipient.activated) return;
    setOperation("invite");
    setError("");
    setNotice("");
    setInvitation(undefined);
    try {
      const response = await createUserInvitation(offer.recipient.id);
      if (response.status === 200) {
        setInvitation({ offerId: offer.id, ...response.data });
      } else {
        setError(response.data.title);
        void query.refetch();
      }
    } catch {
      setError("Could not confirm the setup link. Check the connection before creating another.");
    } finally {
      setOperation(undefined);
    }
  }

  async function copySetupLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Setup link copied.");
    } catch {
      setNotice("Select and copy the link from the field.");
    }
  }

  async function manage(action: "offer" | "cancel") {
    if (busy || !reachable) return;
    setOperation(action);
    setError("");
    setNotice("");
    setConfirmation(undefined);
    try {
      if (action === "offer" && candidate) {
        const response = await offerCompanyHandoff({ recipientId: candidate.id });
        if (response.status === 200) {
          const updated = response.data;
          client.setQueryData<ReadCompanyReview200>(
            companyReviewQuery.queryKey,
            (current) => current && { ...current, offer: updated },
          );
        } else setError(response.data.title);
      }
      if (action === "cancel" && offer) {
        const response = await cancelCompanyHandoff({ id: offer.id });
        if (response.status === 200) {
          client.setQueryData<ReadCompanyReview200>(
            companyReviewQuery.queryKey,
            (current) => current && { ...current, offer: null },
          );
          setRecipientId("");
          setInvitation(undefined);
        } else setError(response.data.title);
      }
      await client.invalidateQueries({ queryKey: companyReviewQuery.queryKey });
    } catch {
      setError("The change could not be confirmed. Refresh the handoff status before retrying.");
    } finally {
      setOperation(undefined);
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
          {data?.provider && (
            <section className="review-status" aria-label="Installation status">
              <div>
                <h2>Company setup</h2>
                <p>{data.ready ? "Ready for handoff" : "Setup items remaining"}</p>
              </div>
              <div>
                <h2>Client handoff</h2>
                <p>
                  {offer
                    ? "Awaiting client acceptance"
                    : data.ready
                      ? "Choose a client administrator"
                      : "Company setup required"}
                </p>
              </div>
              <div>
                <h2>Live permit work</h2>
                <p>Permit procedures and commissioning pending</p>
              </div>
            </section>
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
                    {areaGaps > 0
                      ? `${areaGaps} named ${areaGaps === 1 ? "area needs" : "areas need"} approval coverage. Resolve these before enabling live permit work.`
                      : "Review area coverage before enabling live permit work."}
                  </p>
                  <ul className="divide-y divide-border border-y border-border">
                    {data.areas.map((area) => (
                      <li className="review-area" key={area.id}>
                        <div className="grid gap-1 min-w-0">
                          <strong>
                            {area.plant} / {area.name}
                          </strong>
                          {area.id === area.plantId ? (
                            <p className="text-sm text-muted-foreground">
                              Unmapped units stay here
                            </p>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              {area.owner.name
                                ? "Owner · " +
                                  area.owner.name +
                                  (area.owner.covered ? " · Covered" : " · Assignment needed")
                                : "Owner · Unassigned"}
                            </p>
                          )}
                          {area.secondApprover.name && (
                            <p className="text-sm text-muted-foreground">
                              Second approver · {area.secondApprover.name} ·{" "}
                              {area.secondApprover.covered ? "Covered" : "Assignment needed"}
                            </p>
                          )}
                        </div>
                        <Button
                          className="justify-self-start"
                          variant="ghost"
                          size="sm"
                          aria-label={`Review assignments for ${area.plant} / ${area.name}`}
                          disabled={busy}
                          onClick={() => openArea(area.plantId, area.id)}
                        >
                          Open assignments <ArrowRight />
                        </Button>
                      </li>
                    ))}
                  </ul>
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
                <p className="font-semibold">{accountStatus(offer.recipient, data.mfaRequired)}</p>
                <p className="text-sm text-muted-foreground">
                  Prepared {displayTime(offer.offeredAt)}.
                </p>
                {offer.recipient.activated ? (
                  <p>
                    {data.mfaRequired
                      ? "Ask the client administrator to sign in and verify their authenticator before accepting the handoff."
                      : "Ask the client administrator to sign in and accept the handoff."}
                  </p>
                ) : (
                  <>
                    <p>
                      Create a one-time link and share it directly with this person.{" "}
                      {data.mfaRequired
                        ? "They’ll set their password and authenticator before accepting."
                        : "They’ll set their password before accepting."}
                    </p>
                    {setupLink && (
                      <div className="grid gap-2">
                        <label className="font-semibold" htmlFor="client-setup-link">
                          Client setup link
                        </label>
                        <Input
                          id="client-setup-link"
                          readOnly
                          value={setupLink.url}
                          onFocus={(event) => event.target.select()}
                        />
                        <p className="text-sm text-muted-foreground">
                          Expires {displayTime(setupLink.expiresAt)}.
                        </p>
                        <Button
                          className="justify-self-start"
                          variant="outline"
                          onClick={() => void copySetupLink(setupLink.url)}
                        >
                          <Copy /> Copy setup link
                        </Button>
                        <p role="status" className="text-sm">
                          {notice}
                        </p>
                      </div>
                    )}
                    <Button
                      className="justify-self-start"
                      variant="outline"
                      disabled={!reachable || busy}
                      pending={operation === "invite"}
                      busyLabel="Creating link…"
                      onClick={() => void createSetupLink()}
                    >
                      {setupLink ? "Replace setup link" : "Create client setup link"}
                    </Button>
                  </>
                )}
                <Button
                  className="justify-self-start"
                  variant="ghost"
                  disabled={!reachable || busy || query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  Refresh handoff status
                </Button>
              </>
            ) : (
              data.provider && (
                <>
                  {nextSetupItem && (
                    <>
                      <Message kind="info">
                        Complete the remaining setup items to prepare the handoff.
                      </Message>
                      <Button
                        className="justify-self-start"
                        variant="outline"
                        disabled={busy}
                        onClick={() => openStep(nextSetupItem.step)}
                      >
                        Open {nextSetupItem.label.toLowerCase()}
                      </Button>
                    </>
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
                  {candidate && (
                    <p className="text-sm text-muted-foreground">
                      {accountStatus(candidate, data.mfaRequired)}
                    </p>
                  )}
                  <p>
                    {data.retainsProviderAccess
                      ? "The company administrator signs in and accepts the handoff. You keep provider setup access in this internal installation."
                      : "The client administrator signs in and accepts the transfer. Your provider access ends when they accept."}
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
              pending={operation === "cancel"}
              busyLabel="Cancelling…"
              onClick={() => setConfirmation("cancel")}
            >
              Cancel handoff
            </Button>
          ) : (
            <Button
              pending={operation === "offer"}
              busyLabel="Preparing…"
              disabled={!reachable || busy || !data.ready || !candidate}
              onClick={() => setConfirmation("offer")}
            >
              Prepare handoff
            </Button>
          ))}
      </StepActions>
      <AlertDialog
        open={Boolean(confirmation)}
        onOpenChange={(open) => {
          if (!open) setConfirmation(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation === "cancel" ? "Cancel this handoff?" : "Confirm client administrator"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation === "cancel"
                ? `${offer?.recipient.name ?? "The nominee"} will lose this pending transfer. You can prepare another handoff later.`
                : data?.retainsProviderAccess
                  ? `${candidate?.name ?? "This person"} will become company administrator when they accept. Your provider setup access continues.`
                  : `${candidate?.name ?? "This person"} will take over administration of ${data?.companyName ?? "this installation"} when they accept. Thaarei Ventures setup access and sessions will end at that point.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmation === "cancel" ? "destructive" : "default"}
              disabled={!reachable || busy}
              onClick={() => confirmation && void manage(confirmation)}
            >
              {confirmation === "cancel" ? "Confirm cancellation" : "Confirm handoff"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
    queryFn: async ({ signal }) => {
      const response = await readHandoffInvitation({ signal });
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
            {data.offer.retainsProviderAccess
              ? "When you accept, you become company administrator. The provider setup account keeps its access in this internal installation."
              : "When you accept, you take over company administration. The provider setup account loses access and its sessions end."}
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
