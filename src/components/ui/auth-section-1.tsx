"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { ButtonHTMLAttributes } from "react";
import { Link } from "react-router-dom";
import { BuildingsIcon, CircleNotchIcon as Loader2, KeyIcon } from "@phosphor-icons/react";
import type { SwarmShape } from "@/components/swarm/engine";
import { SwarmField } from "@/components/swarm/SwarmField";
import { VxPage } from "@/features/marketing-site/vx/VxPage";

/* The sign-in and sign-up screens, on swarm-ai.framer.website/sign-in and
   /sign-up (10/12/2026): the site's bar and foot around them; a mono label,
   the title set large, a grey line, mono labels over grey filled fields, an
   ink pill the width of the form, "or" between hairlines, outlined pills for
   the other ways in, a ruled line that sends you to the other page; on the
   right a dark panel whose strokes gather into a key (sign in) or "You"
   (sign up), two mono lines at its foot. Purely presentational: the pages own
   the Supabase calls and pass the submit handler, the pending flag and the
   messages back in. */

export type AuthMode = "login" | "signup";

export type AuthSubmitPayload = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  /* Signup only: the box is an opt-OUT, so `true` means "don't email me". */
  marketingOptOut: boolean;
};

export type AuthSocialProvider = "google" | "apple";

/* A company identity provider (Entra ID, Keycloak, a SAML IdP), configured by
   the organisation's admins. */
export type AuthSsoProvider = {
  id: string;
  label: string;
  preset: "entra" | "keycloak" | "generic";
};

/* The links: the brand blue on white, and the accent green on the ink — the
   one place a green reads on a dark ground. */
const LINK = "text-[color:var(--vx-text)] underline decoration-[color:var(--vx-line-2)] underline-offset-4 transition-colors hover:decoration-[color:var(--vx-text)]";

export function AuthSection({
  mode,
  submitting = false,
  error,
  info,
  onSubmit,
  onSocial,
  ssoProviders,
  onSso,
  passwordEnabled = true,
  ssoSetupHref,
  onSsoDiscover,
}: {
  mode: AuthMode;
  submitting?: boolean;
  error?: string | null;
  info?: string | null;
  onSubmit: (payload: AuthSubmitPayload) => void;
  onSocial?: (provider: AuthSocialProvider) => void;
  ssoProviders?: AuthSsoProvider[];
  onSso?: (id: string) => void;
  /* False when the organisation signs in through its SSO only: the email form,
     the social buttons and the sign-up link go away. */
  passwordEnabled?: boolean;
  /* Login only: where an owner or admin goes to connect the company's identity
     provider. The page behind it asks for a session like any other. */
  ssoSetupHref?: string;
  /* Login only, shared instance: the address finds its company's provider. */
  onSsoDiscover?: (email: string) => void;
}) {
  const isSignup = mode === "signup";
  const hasSso = !!onSso && !!ssoProviders?.length;
  const showSocial = passwordEnabled && !!onSocial;

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [marketingOptOut, setMarketingOptOut] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [ssoStep, setSsoStep] = useState(false);
  const canDiscover = !submitting && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  const canSubmit =
    !submitting &&
    email.trim().length > 0 &&
    password.length >= (isSignup ? 8 : 1) &&
    (!isSignup || acceptedTerms);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim(),
      password,
      marketingOptOut,
    });
  }

  return (
    <VxPage>
      <section className="pb-20 pt-6 md:pb-28">
        <div className="mx-auto grid max-w-[1440px] gap-10 px-5 sm:px-9 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
          <div className="flex items-start lg:pt-16">
            <div className="mx-auto w-full max-w-[440px] lg:mx-0 lg:ml-[8%]">
              <p data-enter className="vx-label text-[color:var(--vx-muted)]">{isSignup ? "Start free" : "Sign in"}</p>
              <h1
                data-enter
                style={{ animationDelay: "80ms" }}
                className="mt-5 text-[clamp(52px,5.4vw,76px)] font-normal leading-[0.98] tracking-[-0.045em]"
              >
                {isSignup ? "Create your account." : "Welcome back."}
              </h1>
              <p data-enter style={{ animationDelay: "140ms" }} className="mt-5 text-[17px] leading-[1.45] text-[color:var(--vx-muted)]">
                {isSignup
                  ? "Your first collaborator in minutes. It reads where your data lives and asks before it writes."
                  : "Sign in to your collaborators. Everything they wrote while you were away is on the record."}
              </p>

              {hasSso && (
                <div className="mt-8 grid gap-2">
                  {ssoProviders!.map((p) => (
                    <SocialButton
                      key={p.id}
                      icon={<SsoIcon preset={p.preset} />}
                      label={`Continue with ${p.label}`}
                      onClick={() => onSso!(p.id)}
                      disabled={submitting}
                    />
                  ))}
                </div>
              )}

              {!isSignup && onSsoDiscover && (
                <div className="mt-8">
                  {ssoStep ? (
                    <form
                      className="grid gap-3"
                      onSubmit={(e) => { e.preventDefault(); if (canDiscover) onSsoDiscover(email.trim()); }}
                      noValidate
                    >
                      <FieldBox label="Work email" type="email" name="email" autoComplete="email" placeholder="you@company.com" required value={email} onValueChange={setEmail} />
                      <InkButton type="submit" disabled={!canDiscover}>
                        {submitting ? <Loader2 className="size-5 animate-spin" /> : <BuildingsIcon className="size-5" />}
                        Continue with company SSO
                      </InkButton>
                      <button type="button" onClick={() => setSsoStep(false)} className="text-[14px] text-[color:var(--vx-muted)] hover:text-[color:var(--vx-text)]">
                        Back
                      </button>
                    </form>
                  ) : (
                    <SocialButton
                      icon={<BuildingsIcon className="size-5" />}
                      label="Continue with company SSO"
                      onClick={() => setSsoStep(true)}
                      disabled={submitting}
                    />
                  )}
                </div>
              )}

              {passwordEnabled && !ssoStep && (
                <form className="mt-8 space-y-4" onSubmit={handleSubmit} noValidate>
                  {isSignup && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FieldBox label="First name" name="given-name" autoComplete="given-name" placeholder="Ada" value={firstName} onValueChange={setFirstName} />
                      <FieldBox label="Last name" name="family-name" autoComplete="family-name" placeholder="Lovelace" value={lastName} onValueChange={setLastName} />
                    </div>
                  )}

                  <FieldBox label="Work email" type="email" name="email" autoComplete="email" placeholder="you@company.com" required value={email} onValueChange={setEmail} />
                  <FieldBox
                    label={isSignup ? "Password, 8 characters or more" : "Password"}
                    type="password"
                    name="password"
                    autoComplete={isSignup ? "new-password" : "current-password"}
                    required
                    minLength={isSignup ? 8 : undefined}
                    value={password}
                    onValueChange={setPassword}
                  />

                  {isSignup ? (
                    <div className="space-y-3 px-1 pt-1 text-[14px] leading-5 text-[color:var(--vx-muted)]">
                      <CheckboxLine checked={marketingOptOut} onCheckedChange={setMarketingOptOut}>
                        I don&apos;t want emails about new features
                      </CheckboxLine>
                      <CheckboxLine checked={acceptedTerms} onCheckedChange={setAcceptedTerms}>
                        I agree to the{" "}
                        <Link to="/docs" className={LINK}>
                          Terms of Service
                        </Link>{" "}
                        and the{" "}
                        <Link to="/docs" className={LINK}>
                          Privacy Policy
                        </Link>
                      </CheckboxLine>
                    </div>
                  ) : (
                    <div className="px-1 text-[14px] text-[color:var(--vx-muted)]">
                      Trouble signing in?{" "}
                      <Link to="/contact" className={LINK}>
                        Contact support
                      </Link>
                    </div>
                  )}

                  <InkButton type="submit" disabled={!canSubmit} className="!mt-6">
                    {submitting && <Loader2 className="size-5 animate-spin" />}
                    {isSignup ? "Create account" : "Sign in"}
                  </InkButton>
                </form>
              )}

              {showSocial && !ssoStep && (
                <>
                  <div className="vx-label my-6 flex items-center gap-4 text-[color:var(--vx-quiet)]">
                    <span className="h-px flex-1 bg-[color:var(--vx-line)]" />
                    or
                    <span className="h-px flex-1 bg-[color:var(--vx-line)]" />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <SocialButton icon={<GoogleIcon />} label="Continue with Google" onClick={() => onSocial!("google")} disabled={submitting} />
                    <SocialButton icon={<AppleIcon />} label="Continue with Apple" onClick={() => onSocial!("apple")} disabled={submitting} />
                  </div>
                </>
              )}

              {info && <p className="mt-5 text-[15px] text-[color:var(--vx-go)]">{info}</p>}
              {error && <p className="mt-5 text-[15px] text-[color:var(--vx-hot)]">{error}</p>}

              {passwordEnabled && (
                <p className="mt-8 border-t border-[color:var(--vx-line)] pt-6 text-[17px] text-[color:var(--vx-muted)]">
                  {isSignup ? (
                    <>
                      Already have an account?{" "}
                      <Link to="/login" className="text-[color:var(--vx-text)] hover:opacity-75">
                        Sign in →
                      </Link>
                    </>
                  ) : (
                    <>
                      New to Cyber?{" "}
                      <Link to="/signup" className="text-[color:var(--vx-text)] hover:opacity-75">
                        Start free →
                      </Link>
                    </>
                  )}
                </p>
              )}

              {!isSignup && ssoSetupHref && (
                <p className="mt-3 flex items-center gap-2 text-[14px] text-[color:var(--vx-muted)]">
                  <BuildingsIcon className="size-4 shrink-0" />
                  <span>
                    Company identity provider?{" "}
                    <Link to={ssoSetupHref} className={LINK}>
                      Set up SSO
                    </Link>
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* The panel: dark, its strokes gathering into a key to sign in and
              into "You" to sign up, two mono lines at its foot. */}
          <div className="vx-dark vx-panel relative hidden min-h-[720px] bg-[color:var(--vx-page)] lg:block">
            <SwarmField
              tone="dark"
              shape={isSignup ? YOU : KEY}
              density={0.012}
              maxCount={12000}
              free={0.12}
              tint={0.5}
              drift={1.6}
              fit={{ x: 0.5, y: 0.48, w: isSignup ? 0.68 : 0.64, h: isSignup ? 0.4 : 0.64 }}
            />
            <div className="vx-label absolute inset-x-8 bottom-6 flex justify-between text-[color:var(--vx-quiet)]">
              <span>{isSignup ? "You keep the last word" : "Every write still waits for you"}</span>
              <span>{isSignup ? "Ready in minutes" : "Keys never reach a model"}</span>
            </div>
          </div>
        </div>
      </section>
    </VxPage>
  );
}

/** The key the strokes gather into on the sign-in panel. */
const KEY: SwarmShape = {
  kind: "mask",
  key: "auth-key",
  draw: (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    ctx.rotate(-Math.PI / 4);
    ctx.translate(-s / 2, -s / 2);
    ctx.lineWidth = s * 0.105;
    ctx.beginPath();
    ctx.arc(s * 0.26, s * 0.5, s * 0.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.4, s * 0.5);
    ctx.lineTo(s * 0.9, s * 0.5);
    ctx.moveTo(s * 0.74, s * 0.5);
    ctx.lineTo(s * 0.74, s * 0.62);
    ctx.moveTo(s * 0.85, s * 0.5);
    ctx.lineTo(s * 0.85, s * 0.66);
    ctx.stroke();
  },
};

const YOU: SwarmShape = { kind: "glyph", text: "You", weight: 500 };

function InkButton({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={`flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[color:var(--vx-inv)] text-[15px] font-medium text-[color:var(--vx-on-inv)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 ${className ?? ""}`}
    >
      {children}
    </button>
  );
}

function SocialButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-[46px] w-full items-center justify-center gap-2.5 rounded-full border border-[color:var(--vx-line-2)] px-4 text-[15px] font-medium leading-none text-[color:var(--vx-text)] transition-colors hover:bg-[color:var(--vx-fill)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="shrink-0">{icon}</span>
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

/* The reference's field: a mono label above a grey filled box. */
function FieldBox({
  label,
  value,
  onValueChange,
  type = "text",
  name,
  autoComplete,
  required,
  minLength,
  placeholder,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  type?: string;
  name?: string;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="vx-label mb-2 block text-[color:var(--vx-muted)]">{label}</span>
      <input
        type={type}
        name={name}
        value={value}
        autoComplete={autoComplete}
        required={required}
        minLength={minLength}
        placeholder={placeholder}
        onChange={(event) => onValueChange(event.target.value)}
        className="h-[52px] w-full rounded-[14px] border border-[color:var(--vx-line)] bg-[color:var(--vx-soft)] px-4 text-[16px] text-[color:var(--vx-text)] outline-none transition-colors placeholder:text-[color:var(--vx-quiet)] focus:border-[color:var(--vx-line-2)] focus:bg-[color:var(--vx-card)]"
      />
    </label>
  );
}

function CheckboxLine({
  children,
  checked,
  onCheckedChange,
}: {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3">
      <span className="relative mt-0.5 size-4 shrink-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onCheckedChange(event.target.checked)}
          className="peer size-full appearance-none rounded-[5px] border border-[color:var(--vx-line-2)] bg-[color:var(--vx-soft)] checked:border-[color:var(--vx-inv)] checked:bg-[color:var(--vx-inv)]"
        />
        <svg
          viewBox="0 0 12 12"
          className="pointer-events-none absolute inset-0 hidden size-full p-0.5 text-[color:var(--vx-on-inv)] peer-checked:block"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 6.2 5 8.1 9 3.9"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span>{children}</span>
    </label>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.84Z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"
        fill="#EB4335"
      />
    </svg>
  );
}

function SsoIcon({ preset }: { preset: AuthSsoProvider["preset"] }) {
  if (preset === "entra") {
    return (
      <svg width="16" height="16" viewBox="0 0 23 23" aria-hidden="true">
        <path fill="#f25022" d="M1 1h10v10H1z" />
        <path fill="#7fba00" d="M12 1h10v10H12z" />
        <path fill="#00a4ef" d="M1 12h10v10H1z" />
        <path fill="#ffb900" d="M12 12h10v10H12z" />
      </svg>
    );
  }
  if (preset === "keycloak") return <KeyIcon className="size-[18px]" />;
  return <BuildingsIcon className="size-[18px]" />;
}

function AppleIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M17.05 12.54c-.03-3.02 2.47-4.47 2.58-4.54-1.41-2.06-3.6-2.34-4.38-2.37-1.86-.19-3.64 1.1-4.58 1.1-.95 0-2.42-1.07-3.98-1.04-2.05.03-3.94 1.19-4.99 3.02-2.13 3.69-.54 9.16 1.53 12.15 1.01 1.46 2.22 3.1 3.81 3.04 1.53-.06 2.11-.99 3.96-.99s2.37.99 3.99.96c1.65-.03 2.69-1.49 3.69-2.96 1.16-1.69 1.64-3.33 1.66-3.41-.04-.02-3.2-1.23-3.24-4.87ZM14.03 3.66c.84-1.02 1.41-2.43 1.25-3.84-1.21.05-2.68.81-3.55 1.83-.78.9-1.46 2.34-1.28 3.72 1.35.1 2.73-.69 3.58-1.71Z" />
    </svg>
  );
}

export default AuthSection;
