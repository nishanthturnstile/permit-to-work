import { zodResolver } from "@hookform/resolvers/zod";
import { lazy, Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Help } from "@/components/help";
import { Message } from "@/components/message";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { auth } from "./auth-client";
import { Panel } from "./setup-panel";
import { errorText } from "./setup-status";

const SetupQrCode = lazy(() =>
  import("qrcode.react").then(({ QRCodeSVG }) => ({ default: QRCodeSVG })),
);

const totpSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter a six-digit code") });
export function CodeForm({ onDone }: { onDone: () => Promise<unknown> }) {
  const form = useForm({ resolver: zodResolver(totpSchema) });
  const [failure, setFailure] = useState("");
  return (
    <form
      className="grid min-w-0 gap-4"
      noValidate
      onSubmit={form.handleSubmit(async ({ code }) => {
        setFailure("");
        try {
          const { error } = await auth.twoFactor.verifyTotp({ code, trustDevice: false });
          if (error)
            throw new Error(
              error.status === 429
                ? "Too many attempts. Wait before trying again."
                : "The code could not be verified. Try the current code or sign in again.",
            );
          await onDone();
        } catch (error) {
          setFailure(errorText(error, "Could not verify the code"));
        }
      })}
    >
      <FieldGroup className="gap-4">
        <TextField
          label="Authenticator code"
          error={form.formState.errors.code?.message}
          id="authenticator-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="font-mono"
          maxLength={6}
          {...form.register("code")}
        />
      </FieldGroup>
      {failure && <Message kind="error">{failure}</Message>}
      <div className="setup-actions">
        <Button type="submit" pending={form.formState.isSubmitting} busyLabel="Verifying…">
          Verify code
        </Button>
      </div>
    </form>
  );
}

const enrollmentSchema = z.object({ password: z.string().min(1, "Enter your password") });
export function Enroll({ onDone }: { onDone: () => Promise<unknown> }) {
  const form = useForm({ resolver: zodResolver(enrollmentSchema) });
  const [uri, setUri] = useState("");
  const [failure, setFailure] = useState("");
  return (
    <Panel title="Set up an authenticator">
      {uri ? (
        <>
          <p className="setup-intro">
            Scan this code with your authenticator app, then enter its six-digit code.
          </p>
          <div className="setup-qr">
            <Suspense fallback={null}>
              <SetupQrCode
                value={uri}
                size={176}
                marginSize={4}
                title="Authenticator setup QR code"
              />
            </Suspense>
          </div>
          <Help label="Enter the setup key instead">
            <code className="wrap-anywhere">{new URL(uri).searchParams.get("secret")}</code>
          </Help>
          <CodeForm onDone={onDone} />
        </>
      ) : (
        <>
          <p className="setup-intro">
            Confirm your password to generate an offline authenticator setup code.
          </p>
          <form
            className="grid min-w-0 gap-4"
            noValidate
            onSubmit={form.handleSubmit(async ({ password }) => {
              setFailure("");
              try {
                const result = await auth.twoFactor.enable({ password });
                if (
                  result.error ||
                  !result.data ||
                  !("totpURI" in result.data) ||
                  !result.data.totpURI
                ) {
                  throw new Error("Could not start enrollment. Check your password.");
                }
                form.reset();
                setUri(result.data.totpURI);
              } catch (error) {
                setFailure(errorText(error, "Could not start enrollment"));
              }
            })}
          >
            <FieldGroup className="gap-4">
              <TextField
                label="Confirm password"
                error={form.formState.errors.password?.message}
                id="confirm-password"
                type="password"
                autoComplete="current-password"
                {...form.register("password")}
              />
            </FieldGroup>
            {failure && <Message kind="error">{failure}</Message>}
            <div className="setup-actions">
              <Button
                type="submit"
                pending={form.formState.isSubmitting}
                busyLabel="Preparing setup…"
              >
                Show setup code
              </Button>
            </div>
          </form>
        </>
      )}
    </Panel>
  );
}
