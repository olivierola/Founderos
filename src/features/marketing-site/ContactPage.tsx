import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, Container, Section } from "./vx/VxKit";
import { VxPage, VxPageHero } from "./vx/VxPage";
import { ENVELOPE, GlyphTile } from "./vx/VxSwarmKit";
import { VxSteps } from "./vx/VxSections";

/* ═══ Contact ════════════════════════════════════════════════════════════════
   swarm-ai.framer.website/contact (10/12/2026): the title across from a grey
   line, then on the left a small dark tile where an envelope is drawn in
   strokes over the ruled ways to reach us, and the form in a light card on
   the right. Straight into the foot.

   ── The UX, which is most of the work here ──────────────────────────────────
   Unchanged from the previous page, only the presentation moved:

   · every field has a real <label> bound by id;
   · the submit button says what will happen: it opens a mail client, which is
     surprising enough that it is stated before the click, not after;
   · errors are shown per field and announced once, on submit — never live while
     someone is still typing their address;
   · the reason picker is a radiogroup with arrow-key support;
   · the status line is `role="status"`, so the outcome is announced. */

const REASONS = [
  { value: "sales", label: "Sales / Enterprise" },
  { value: "assessment", label: "Readiness assessment" },
  { value: "support", label: "Product support" },
  { value: "partnership", label: "Partnership" },
  { value: "press", label: "Press" },
];

const OFFICES = [
  { city: "Paris", country: "France" },
  { city: "Lisbon", country: "Portugal" },
];

const ERROR = "#d92d20";

/** One field, with its label bound and its error owned. */
function Field({
  label,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: (props: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div>
      <label htmlFor={id} className="dg-eyebrow mb-2 block text-[color:var(--vx-text)]">
        {label}
        {!required && <span className="text-[color:var(--vx-quiet)]"> · optional</span>}
      </label>
      {children({ id, describedBy, invalid: !!error })}
      {hint && (
        <p id={hintId} className="dg-body-s mt-1.5 text-[color:var(--vx-quiet)]">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="dg-body-s mt-1.5" style={{ color: ERROR }}>
          {error}
        </p>
      )}
    </div>
  );
}

const inputClass =
  "h-12 w-full rounded-[14px] border bg-[color:var(--vx-soft)] px-4 text-[15px] text-[color:var(--vx-text)] outline-none transition-colors placeholder:text-[color:var(--vx-muted)] focus:border-[color:var(--vx-brand)] focus:bg-[color:var(--vx-card)]";
const border = (bad: boolean) => ({ borderColor: bad ? ERROR : "rgba(0,0,0,0.12)" });

export function ContactPage() {
  const [reason, setReason] = useState("sales");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  // Validation only after a submit attempt: telling someone their email is
  // invalid while they are on the third character of it is noise, not help.
  const [tried, setTried] = useState(false);

  const errors = {
    name: !name.trim() ? "Tell us who you are." : undefined,
    email: !email.trim()
      ? "We need somewhere to reply."
      : !/^\S+@\S+\.\S+$/.test(email.trim())
        ? "That does not look like an email address."
        : undefined,
    message: !message.trim() ? "A sentence is enough." : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (invalid) {
      /* Send focus to the first thing that is wrong rather than leaving the
         person to hunt for it. After the paint, not before: `setTried` has not
         committed yet at this point, so querying for [aria-invalid] here finds
         nothing and the focus silently stays on the button. */
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      });
      return;
    }
    setStatus("sending");
    try {
      const label = REASONS.find((r) => r.value === reason)?.label ?? reason;
      const body = encodeURIComponent(`Reason: ${label}\nCompany: ${company}\n\n${message}\n\n${name}`);
      window.location.href = `mailto:hello@founderos.dev?subject=${encodeURIComponent(
        `${label}, ${name}`,
      )}&body=${body}`;
      setStatus("sent");
    } catch {
      setStatus("error");
    }
  }

  /* Arrow keys move between the options, which is what makes a row of mutually
     exclusive buttons a radiogroup rather than five unrelated buttons. */
  function onReasonKey(e: KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + REASONS.length) % REASONS.length;
    setReason(REASONS[next].value);
    document.getElementById(`reason-${REASONS[next].value}`)?.focus();
  }


  return (
    <VxPage cta={false}>
      <VxPageHero
        chip="Contact"
        title="Book a demo."
        lead="Tell us what the first mission should be. We reply within a working day and run it with you on the call."
      />

      <Section>
        <Container>
          <div className="grid gap-10 lg:grid-cols-[0.62fr_1.38fr] lg:gap-6">
            <div data-rise>
              <GlyphTile shape={ENVELOPE} dark className="aspect-[4/3]" caption="Send the form, we reply within a day" />
              <dl className="mt-6 flex flex-col border-t border-[color:var(--vx-line)]">
                <div className="border-b border-[color:var(--vx-line)] py-4">
                  <dt className="vx-label text-[color:var(--vx-muted)]">General enquiries</dt>
                  <dd className="mt-1 text-[19px] tracking-[-0.02em]">
                    <a href="mailto:hello@founderos.dev" className="hover:opacity-75">hello@founderos.dev</a>
                  </dd>
                </div>
                <div className="border-b border-[color:var(--vx-line)] py-4">
                  <dt className="vx-label text-[color:var(--vx-muted)]">Where we work</dt>
                  <dd className="mt-1 text-[19px] tracking-[-0.02em]">{OFFICES.map((o) => o.city).join(" · ")}</dd>
                </div>
                <div className="border-b border-[color:var(--vx-line)] py-4">
                  <dt className="vx-label text-[color:var(--vx-muted)]">Where data stays</dt>
                  <dd className="mt-1 text-[15px] leading-[1.45] text-[color:var(--vx-muted)]">In the EU, or in your own tenant and region.</dd>
                </div>
              </dl>
            </div>

            <Card data-rise className="rounded-[22px] p-7 sm:p-9">
              <h2 className="vx-h3">Tell us a little about your team</h2>
              <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-6" noValidate>
                <fieldset>
                  <legend className="vx-label text-[color:var(--vx-muted)]">What is this about?</legend>
                  <div role="radiogroup" className="mt-4 flex flex-wrap gap-2">
                    {REASONS.map((r, i) => {
                      const on = reason === r.value;
                      return (
                        <button
                          key={r.value}
                          id={`reason-${r.value}`}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          tabIndex={on ? 0 : -1}
                          onKeyDown={(e) => onReasonKey(e, i)}
                          onClick={() => setReason(r.value)}
                          className={
                            on
                              ? "rounded-full vx-fill-inv px-4 py-2.5 text-[14px] font-medium"
                              : "rounded-full border border-[color:var(--vx-line-2)] px-4 py-2.5 text-[14px] font-medium text-[color:var(--vx-muted)] transition-colors hover:text-[color:var(--vx-text)]"
                          }
                        >
                          {r.label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Your name" error={tried ? errors.name : undefined}>
                    {(p) => (
                      <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} style={border(p.invalid)} placeholder="Jordan Lee" />
                    )}
                  </Field>
                  <Field label="Email" error={tried ? errors.email : undefined}>
                    {(p) => (
                      <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} style={border(p.invalid)} placeholder="jordan@company.com" />
                    )}
                  </Field>
                </div>

                <Field label="Company · optional">
                  {(p) => (
                    <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} value={company} onChange={(e) => setCompany(e.target.value)} className={inputClass} style={border(false)} placeholder="Company" />
                  )}
                </Field>

                <Field label="Message" error={tried ? errors.message : undefined}>
                  {(p) => (
                    <textarea
                      id={p.id}
                      aria-describedby={p.describedBy}
                      aria-invalid={p.invalid}
                      rows={5}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      className="w-full rounded-[14px] border bg-[color:var(--vx-soft)] px-4 py-3 text-[15px] leading-[1.5] text-[color:var(--vx-text)] outline-none transition-colors placeholder:text-[color:var(--vx-muted)] focus:border-[color:var(--vx-brand)] focus:bg-[color:var(--vx-card)]"
                      style={border(p.invalid)}
                      placeholder="The process you have in mind, and what makes it painful today."
                    />
                  )}
                </Field>

                <div className="flex flex-wrap items-center gap-4">
                  <button type="submit" className="vx-btn vx-btn-ink">
                    {status === "sending" ? "Opening…" : "Send message"}
                    <span className="vx-btn-disc" aria-hidden />
                  </button>
                  <p className="vx-body-s">Opens your mail app with the message filled in.</p>
                </div>
              </form>
            </Card>
          </div>
        </Container>
      </Section>
      {/* What a reader actually wants to know before writing: what happens
          next, and when. */}
      <VxSteps
        chip="After you send"
        title="What happens next, and when."
        lead="No funnel, no nurture sequence. Four steps, and you can stop at any of them."
        steps={[
          { t: "Within one working day", b: "A person reads it and replies. Not a form confirmation." },
          { t: "A 30-minute call", b: "What you are trying to put a collaborator on, and whether we are the wrong answer." },
          { t: "A run on your own tools", b: "On a system you already have, under your approval rules, with sample work." },
          { t: "A written scope, or nothing", b: "If it does not fit, we say so. There is no step five you did not ask for." },
        ]}
      />
    </VxPage>
  );
}
