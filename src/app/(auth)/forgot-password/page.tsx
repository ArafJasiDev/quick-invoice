"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import {
  Alert,
  Card,
  Field,
  Spinner,
  inputClassName,
  primaryButtonClassName,
} from "@/components/ui";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isValidEmail } from "@/lib/validation";

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | undefined>();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSent(false);

    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setEmailError("Enter your business email address.");
      return;
    }
    if (!isValidEmail(trimmed)) {
      setEmailError("Enter an email address in the format you@example.com.");
      return;
    }

    setEmailError(undefined);
    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo,
      });
      if (error) {
        setFormError(error.message);
        return;
      }
      setSent(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not send reset email.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-6">
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {sent ? (
          <Alert variant="success">
            Reset link sent! Check your inbox for <strong>{email.trim().toLowerCase()}</strong>{" "}
            and follow the link to choose a new password.
          </Alert>
        ) : null}
        {formError ? <Alert variant="error">{formError}</Alert> : null}

        <Field id="reset-email" label="Email address" error={emailError} required>
          <input
            id="reset-email"
            name="email"
            type="email"
            autoComplete="email"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError(undefined);
            }}
            aria-invalid={Boolean(emailError)}
            aria-describedby={emailError ? "reset-email-error" : undefined}
            className={inputClassName}
            placeholder="owner@yourbusiness.com"
          />
        </Field>

        <button
          type="submit"
          disabled={submitting}
          className={`${primaryButtonClassName} w-full`}
        >
          {submitting ? "Sending link..." : "Send password reset link"}
        </button>
      </form>
    </Card>
  );
}

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-dvh flex-col justify-center bg-[#f4f6fb] px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="text-center">
          <Link href="/" className="inline-flex items-center gap-2 font-bold text-slate-900">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white shadow-sm">
              QI
            </span>
            <span className="text-xl tracking-tight">Quick Invoice</span>
          </Link>
          <h1 className="mt-4 text-2xl font-bold text-slate-900">Reset your password</h1>
          <p className="mt-1 text-sm text-slate-600">
            Enter your account email and we will send you a password reset link.
          </p>
        </div>

        <Suspense
          fallback={
            <Card className="flex justify-center p-8">
              <Spinner label="Loading..." />
            </Card>
          }
        >
          <ForgotPasswordForm />
        </Suspense>

        <p className="text-center text-sm text-slate-600">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 font-semibold text-blue-700 hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Sign in</span>
          </Link>
        </p>
      </div>
    </div>
  );
}
