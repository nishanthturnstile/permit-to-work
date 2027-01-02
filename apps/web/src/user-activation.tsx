import { activateCompanyUser } from "@ptw/api-client";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { Wordmark } from "@/components/wordmark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Message } from "@/components/message";

export function UserActivation() {
  const token = useLocation({ select: (location) => location.hash });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const validLink = /^[A-Za-z0-9_-]{43}$/.test(token);

  async function activate() {
    if (busy || !validLink) return;
    if (password !== confirm) {
      setError("The passwords must match.");
      return;
    }
    setBusy(true);
    setError("");
    await activateCompanyUser({ token, password })
      .then((response) => {
        if (response.status !== 200) {
          setError(response.data.title);
          return;
        }
        setDone(true);
        setPassword("");
        setConfirm("");
        window.history.replaceState(window.history.state, "", "/user-activation");
      })
      .catch(() => {
        setError(
          "Activation could not be confirmed. If you already completed setup, try signing in.",
        );
      })
      .finally(() => setBusy(false));
  }
  return (
    <>
      <header className="masthead">
        <div className="masthead-inner">
          <Wordmark />
        </div>
      </header>
      <main className="setup">
        <div className="setup-content">
          <section className="setup-task mx-auto">
            <h1>Set up your account</h1>
            {done ? (
              <Message kind="success">
                Your password is set. Sign in with your company email to continue.
              </Message>
            ) : validLink ? (
              <form
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void activate();
                }}
              >
                <label className="grid gap-2">
                  <strong>New password</strong>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    minLength={15}
                    maxLength={128}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
                <label className="grid gap-2">
                  <strong>Confirm password</strong>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    minLength={15}
                    maxLength={128}
                    required
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                  />
                </label>
                <p className="text-sm text-muted-foreground">Use at least 15 characters.</p>
                {error && <Message kind="error">{error}</Message>}
                <Button type="submit" pending={busy} busyLabel="Activating…" disabled={busy}>
                  Activate account
                </Button>
              </form>
            ) : (
              <Message kind="error">
                Ask your setup administrator for a new account setup link.
              </Message>
            )}
            <a className="text-primary underline underline-offset-4" href="/">
              Go to sign in
            </a>
          </section>
        </div>
      </main>
    </>
  );
}
