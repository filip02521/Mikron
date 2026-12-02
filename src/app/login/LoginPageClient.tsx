"use client";

import { Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { LoginDirectoryAccountPublic } from "@/lib/auth/login-directory-public";
import {
  LOGIN_NO_ACCOUNT_HINT,
  LOGIN_OTHER_ACCOUNT_LABEL,
  LOGIN_SUBTITLE_PICKER,
  loginSubtitleForMode,
  loginTitleForMode,
  type LoginSubtitleMode,
} from "@/lib/auth/login-form-copy";
import { resolveClientLoginSubtitleMode } from "@/lib/auth/login-client-subtitle";
import { resolveInitialManualEmailLogin } from "@/lib/auth/login-initial-mode";
import { AuthScreenLayout } from "@/components/auth/AuthScreenLayout";
import { LoginForm, loginAltLinkClass } from "./LoginForm";

function LoginPageClientInner({ accounts }: { accounts: LoginDirectoryAccountPublic[] }) {
  const searchParams = useSearchParams();
  const modeParam = searchParams.get("mode");
  const initialSubtitleMode: LoginSubtitleMode = resolveInitialManualEmailLogin({
    preloadedAccountCount: accounts.length,
    modeParam,
  })
    ? "manual"
    : "picker";
  const [subtitleMode, setSubtitleMode] = useState<LoginSubtitleMode>(initialSubtitleMode);
  const [greetingName, setGreetingName] = useState<string | null>(null);
  const otherAccountRef = useRef<(() => void) | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- subtitle z localStorage przed paint */
  useLayoutEffect(() => {
    setSubtitleMode(
      resolveClientLoginSubtitleMode({ preloadedAccountCount: accounts.length, modeParam })
    );
  }, [accounts.length, modeParam]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleHeaderChange = useCallback((mode: LoginSubtitleMode, displayName: string | null) => {
    setSubtitleMode(mode);
    setGreetingName(displayName);
  }, []);

  const greeting = subtitleMode === "quick" && greetingName ? greetingName : null;

  return (
    <AuthScreenLayout
      title={loginTitleForMode(subtitleMode, greeting)}
      subtitle={loginSubtitleForMode(subtitleMode)}
      headerAction={
        greeting ? (
          <button
            type="button"
            className={loginAltLinkClass}
            onClick={() => otherAccountRef.current?.()}
          >
            {LOGIN_OTHER_ACCOUNT_LABEL}
          </button>
        ) : null
      }
      footer={subtitleMode === "reset" ? null : <p>{LOGIN_NO_ACCOUNT_HINT}</p>}
    >
      <LoginForm
        accounts={accounts}
        onHeaderChange={handleHeaderChange}
        otherAccountRef={otherAccountRef}
      />
    </AuthScreenLayout>
  );
}

export function LoginPageClient({ accounts }: { accounts: LoginDirectoryAccountPublic[] }) {
  return (
    <Suspense
      fallback={
        <AuthScreenLayout title="Zaloguj się" subtitle={LOGIN_SUBTITLE_PICKER}>
          <p className="text-sm text-slate-500">Ładowanie…</p>
        </AuthScreenLayout>
      }
    >
      <LoginPageClientInner accounts={accounts} />
    </Suspense>
  );
}
