"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { authPath, safeReturnTo } from "@/lib/auth/returnTo";

function subscribeToLocation(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}
const locationSnapshot = () => window.location.href;
const emptyLocationSnapshot = () => "";

export default function AuthCodeErrorPage() {
  const href = useSyncExternalStore(subscribeToLocation, locationSnapshot, emptyLocationSnapshot);
  const url = href ? new URL(href) : null;
  const returnTo = safeReturnTo(url?.searchParams.get("returnTo"));
  const params = new URLSearchParams(url?.hash.slice(1) || "");
  const errorDescription = params.get("error_description");
  const isExpired = params.get("error_code") === "otp_expired";

  return (
    <div className="min-h-screen bg-[color:var(--color-surface)] flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-lg p-8 shadow-soft ring-1 ring-[color:var(--color-border)] text-center">
          <div className="text-5xl mb-4">⚠️</div>
          
          <h2 className="text-2xl font-semibold text-[color:var(--color-dark)] mb-3">
            {isExpired ? "Confirmation Link Expired" : "Authentication Error"}
          </h2>
          
          <p className="text-sm text-[color:var(--color-medium)] mb-6 leading-relaxed">
            {isExpired ? (
              <>
                Your email confirmation link has expired or has already been used. 
                Request a new link from the sign-in screen.
              </>
            ) : (
              <>
                There was an error confirming your email. The link may be invalid or expired.
              </>
            )}
          </p>

          <div className="bg-blue-50 rounded-lg p-4 mb-6 text-left">
            <p className="text-sm font-semibold text-blue-900 mb-2">
              What to do next:
            </p>
            <ol className="text-sm text-blue-800 space-y-2 list-decimal list-inside">
              <li>Try logging in with your email and password</li>
              <li>If your email is unconfirmed, use “Resend confirmation email” after signing in</li>
              <li>Open the newest link in the same browser you used to sign up</li>
            </ol>
          </div>

          <div className="flex flex-col gap-3">
            <Link
              href={authPath("/login", returnTo)}
              className="inline-flex items-center justify-center rounded-full bg-[color:var(--color-riviera-blue)] px-6 py-2.5 text-sm font-semibold text-white hover:bg-opacity-90 transition"
            >
              Try Logging In
            </Link>
            <Link
              href={authPath("/signup", returnTo)}
              className="inline-flex items-center justify-center rounded-full border-2 border-[color:var(--color-border)] px-6 py-2.5 text-sm font-semibold text-[color:var(--color-dark)] hover:bg-gray-50 transition"
            >
              Create an account
            </Link>
            <Link
              href="/"
              className="text-sm text-[color:var(--color-medium)] hover:text-[color:var(--color-dark)]"
            >
              ← Back to home
            </Link>
          </div>

          {errorDescription && (
            <div className="mt-6 pt-6 border-t border-[color:var(--color-border)]">
              <p className="text-xs text-[color:var(--color-medium)]">
                Error: {errorDescription}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

