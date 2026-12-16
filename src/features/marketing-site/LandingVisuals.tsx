import type { ReactNode } from "react";
import {
  ChartBarIcon as BarChart3,
  CalendarBlankIcon as Calendar,
  CalendarCheckIcon as CalendarCheck2,
  CheckCircleIcon as CheckCircle2,
  ClipboardTextIcon as ClipboardCheck,
  CodeIcon as Code2,
  DatabaseIcon as Database,
  FileTextIcon as FileText,
  FingerprintIcon as Fingerprint,
  GaugeIcon as Gauge,
  GlobeIcon as Globe,
  HandshakeIcon as Handshake,
  HeadphonesIcon as Headphones,
  StackIcon as Layers,
  ChatCircleIcon as MessageCircle,
  ChartPieIcon as PieChart,
  ArrowsClockwiseIcon as RefreshCw,
  GearSixIcon as Settings,
  ShieldIcon as Shield,
  ShieldCheckIcon as ShieldCheck,
  SparkleIcon as Sparkles,
  ArrowSquareOutIcon as SquareArrowOutUpRight,
  TrendUpIcon as TrendingUp,
  UserIcon as User,
  UserGearIcon as UserCog,
  UsersIcon as Users,
} from "@phosphor-icons/react";

/* Read from CSS vars so a single class on the card re-tints the whole diagram
   (see .amp-viz / .amp-viz-orange / .amp-viz-lime in globals.css). */
const ACCENT = "var(--vz-accent)";
const NEON = "var(--vz-neon)";
const LINE = "var(--vz-line)";
const FILL = "var(--vz-fill)";
const TILE = "var(--vz-tile)";

/* ── Shared chrome ─────────────────────────────────────────────────────────
   Every solution visual sits in a black inner panel at the top of its card. */
function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`relative aspect-[4/4.5] w-full overflow-hidden rounded-xl border border-[color:var(--vx-line)] bg-[color:var(--vx-page)] ${className}`}
    >
      {children}
    </div>
  );
}

/* Neon-outlined header chip that titles each diagram. */
function Chip({
  icon: Icon,
  title,
  sub,
  className = "",
}: {
  icon: typeof Shield;
  title: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-xl border px-3 py-2 ${className}`}
      style={{ borderColor: LINE, background: FILL }}
    >
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
        style={{ borderColor: LINE, background: TILE }}
      >
        <Icon className="h-3.5 w-3.5" style={{ color: NEON }} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[11.5px] font-medium leading-tight text-[color:var(--vx-text)]">{title}</span>
        {sub && <span className="block truncate text-[9.5px] leading-tight text-[color:var(--vx-quiet)]">{sub}</span>}
      </span>
    </div>
  );
}

/* ══ 1. AI readiness scan ═══════════════════════════════════════════════════ */
const MODULES = [
  { icon: PieChart, name: "Finance", level: "L3" },
  { icon: Settings, name: "Operations", level: "L4" },
  { icon: Headphones, name: "Support", level: "L3" },
  { icon: ShieldCheck, name: "Compliance", level: "L3" },
  { icon: Handshake, name: "Onboarding", level: "L2" },
  { icon: Fingerprint, name: "KYC / AML", level: "L4" },
];

const SNAPSHOT = [
  { name: "KYC / AML", pct: 82, level: "L4" },
  { name: "Support", pct: 64, level: "L3" },
  { name: "Operations", pct: 44, level: "L2" },
  { name: "Sales", pct: 24, level: "L1" },
];

export function ReadinessScan() {
  return (
    <Panel>
      <div className="flex h-full flex-col items-center gap-3 p-4">
        <Chip icon={Shield} title="Super intelligence Readiness Scan" />

        {/* Module grid with a sweeping scan line */}
        <div
          className="relative w-full rounded-xl border p-2.5"
          style={{ borderColor: "rgba(255,255,255,0.09)" }}
        >
          <div className="grid grid-cols-3 gap-2">
            {MODULES.map((m) => {
              const Icon = m.icon;
              return (
                <div
                  key={m.name}
                  className="flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2"
                  style={{ borderColor: "rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.02)" }}
                >
                  <Icon className="h-3.5 w-3.5 text-[color:var(--vx-muted)]" />
                  <span className="text-[8.5px] leading-none text-[color:var(--vx-muted)]">{m.name}</span>
                  <span className="rounded border border-[color:var(--vx-line)] px-1 text-[7.5px] leading-[1.4] text-[color:var(--vx-quiet)]">
                    {m.level}
                  </span>
                </div>
              );
            })}
          </div>
          <span
            className="amp-scan amp-neon pointer-events-none absolute inset-x-2 h-px"
            style={{ background: `linear-gradient(90deg, transparent, ${NEON}, transparent)` }}
          />
        </div>

        {/* Maturity snapshot */}
        <div
          className="w-full flex-1 rounded-xl border p-2.5"
          style={{ borderColor: "rgba(255,255,255,0.09)" }}
        >
          <div className="mb-2 flex items-center gap-1.5">
            <BarChart3 className="h-3 w-3" style={{ color: NEON }} />
            <span className="text-[9.5px] text-[color:var(--vx-muted)]">Maturity Snapshot</span>
          </div>
          <div className="space-y-1.5">
            {SNAPSHOT.map((s) => (
              <div key={s.name} className="flex items-center gap-2">
                <span className="w-14 shrink-0 text-[8px] text-[color:var(--vx-quiet)]">{s.name}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[color:var(--vx-fill)]">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${s.pct}%`, background: `linear-gradient(90deg, ${ACCENT}, ${NEON})` }}
                  />
                </span>
                <span className="rounded border border-[color:var(--vx-line)] px-1 text-[7.5px] leading-[1.4] text-[color:var(--vx-quiet)]">
                  {s.level}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}

export function SecuredAgents() {
  return (
    <Panel>
      <div className="flex h-full flex-col items-center gap-2 p-4">
        <Chip icon={Sparkles} title="Secured Cloud collaborators" sub="Inside your tenant" />
        {/* Height-driven: the 3D shield icon displays at optimal size */}
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          <img 
            src="/landing/secure.jpg" 
            alt="Secured Cloud collaborators Shield" 
            className="h-full w-auto max-w-xs rounded-lg drop-shadow-lg object-contain"
          />
        </div>
      </div>
    </Panel>
  );
}

/* ══ 3. Foundation — a command resolving into structured actions ════════════ */
const RESOLVED = [
  { icon: CalendarCheck2, label: "Cancel Meeting", tint: "#5b8def" },
  { icon: FileText, label: "Report Scheduled", tint: ACCENT },
  { icon: Database, label: "Data Compiled", tint: "#8b5cf6" },
  { icon: MessageCircle, label: "Send WhatsApp", tint: "#25d366" },
];

export function FoundationFlow() {
  return (
    <Panel>
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(ellipse at 70% 90%, ${TILE}, transparent 62%)` }}
      />
      <div className="relative flex h-full flex-col justify-center gap-3 p-5">
        <div
          className="flex items-center rounded-lg border px-3 py-2.5"
          style={{ borderColor: ACCENT, background: "rgba(0,0,0,0.6)" }}
        >
          <span className="text-[12px] text-[color:var(--vx-text)]">Schedule We</span>
          <span className="ml-px h-3.5 w-px animate-pulse bg-[color:var(--vx-inv)]" />
        </div>

        <div
          className="rounded-xl border p-2"
          style={{ borderColor: "rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.02)" }}
        >
          {RESOLVED.map((r, i) => {
            const Icon = r.icon;
            return (
              <div
                key={r.label}
                // Rows resolve one after another, as if the command were being
                // executed rather than listed.
                className="amp-seq flex items-center gap-2.5 rounded-lg px-2 py-2"
                style={{ animationDelay: `${i * 0.42}s` }}
              >
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                  style={{ background: `${r.tint}26` }}
                >
                  <Icon className="h-3.5 w-3.5" style={{ color: r.tint }} />
                </span>
                <span className="text-[11.5px] text-[color:var(--vx-text)]">{r.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

/* ══ 4. Adoption — champions lighting up across the org chart ═══════════════ */
const SEATS = [
  { champion: false, badge: MessageCircle },
  { champion: true, badge: Sparkles },
  { champion: true, badge: MessageCircle },
  { champion: false, badge: BarChart3 },
  { champion: true, badge: CheckCircle2 },
  { champion: true, badge: Users },
  { champion: false, badge: FileText },
  { champion: false, badge: Sparkles },
  { champion: false, badge: Calendar },
];

export function AdoptionGrid() {
  return (
    <Panel>
      <div className="flex h-full flex-col items-center gap-3 p-4">
        <Chip icon={UserCog} title="Adoption & Change Enablement" sub="Human-led adoption" />

        <div className="flex w-full flex-1 items-center gap-2.5">
          <div
            className="grid flex-1 grid-cols-3 gap-2 rounded-xl border p-2.5"
            style={{ borderColor: "rgba(255,255,255,0.09)" }}
          >
            {SEATS.map((s, i) => {
              const Badge = s.badge;
              return (
                <div
                  key={i}
                  // Champions light up one after another — adoption spreading
                  // through the org rather than a frozen snapshot.
                  className={`relative flex h-10 items-center justify-center rounded-lg border ${s.champion ? "amp-seq" : ""}`}
                  style={{
                    borderColor: s.champion ? "var(--vz-line)" : "rgba(255,255,255,0.1)",
                    background: s.champion ? "var(--vz-fill)" : "rgba(255,255,255,0.02)",
                    boxShadow: s.champion ? `0 0 12px var(--vz-glow)` : "none",
                    animationDelay: `${i * 0.3}s`,
                  }}
                >
                  <User className="h-4 w-4" style={{ color: s.champion ? NEON : "rgba(255,255,255,0.45)" }} />
                  <span
                    className="absolute -bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded border bg-[color:var(--vx-page)]"
                    style={{ borderColor: s.champion ? LINE : "rgba(255,255,255,0.12)" }}
                  >
                    <Badge className="h-2 w-2" style={{ color: s.champion ? NEON : "rgba(255,255,255,0.4)" }} />
                  </span>
                </div>
              );
            })}
          </div>

          {/* Adoption meter */}
          <div
            className="flex h-full w-8 shrink-0 flex-col gap-1 rounded-lg border p-1"
            style={{ borderColor: "rgba(255,255,255,0.09)" }}
          >
            <span className="text-center text-[7px] leading-none text-[color:var(--vx-quiet)]">Adopt.</span>
            {[0.95, 0.75, 1, 0.5, 0.28, 0.14, 0.08, 0.05].map((o, i) => (
              <span
                key={i}
                className="block flex-1 rounded-sm"
                style={{ background: i === 2 ? "#fff" : `color-mix(in srgb, var(--vz-accent) ${Math.round(o*100)}%, transparent)` }}
              />
            ))}
          </div>
        </div>

        <Chip icon={TrendingUp} title="Adoption grows through champions" sub="Enable, coach, reinforce" className="w-full" />
      </div>
    </Panel>
  );
}

/* ══ 5. Governance — controls checked off, resolving to one verdict ═════════ */
const CONTROLS = [
  { icon: ShieldCheck, label: "Permissions" },
  { icon: Fingerprint, label: "MFA" },
  { icon: FileText, label: "DLP Policy" },
  { icon: ClipboardCheck, label: "Compliance" },
  { icon: SquareArrowOutUpRight, label: "Private Endpoints" },
  { icon: User, label: "Owner" },
  { icon: Layers, label: "Center of Excellence" },
  { icon: Calendar, label: "Review" },
];

export function GovernanceCloud() {
  return (
    <Panel>
      <div className="flex h-full flex-col items-center justify-between p-4">
        <Chip icon={Shield} title="Collaborator & governance" />
        <span className="h-3 w-px" style={{ background: NEON }} />

        <div
          className="grid w-full grid-cols-2 gap-1.5 rounded-xl border p-2"
          style={{ borderColor: LINE, background: FILL }}
        >
          {CONTROLS.map((c, i) => {
            const Icon = c.icon;
            return (
              <div
                key={c.label}
                // Controls clear one by one, like a review pass running.
                className="amp-seq flex items-center gap-1.5 rounded-lg border px-2 py-1.5"
                style={{
                  borderColor: "rgba(255,255,255,0.1)",
                  background: "rgba(0,0,0,0.5)",
                  animationDelay: `${i * 0.26}s`,
                }}
              >
                <Icon className="h-3 w-3 shrink-0 text-[color:var(--vx-muted)]" />
                <span className="min-w-0 flex-1 truncate text-[9.5px] text-[color:var(--vx-text)]">{c.label}</span>
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
              </div>
            );
          })}
        </div>

        <span className="h-3 w-px" style={{ background: NEON }} />
        <Chip icon={ShieldCheck} title="Governed. Trusted. Aligned." />
      </div>
    </Panel>
  );
}

/* ══ 6. Managed run — request → team → evolving platform ════════════════════ */
const TEAM = [
  { icon: UserCog, label: "Architect", on: false },
  { icon: User, label: "Consultant", on: true },
  { icon: Code2, label: "Developer", on: false },
];

const LOOP = [
  { icon: Settings, label: "Operate" },
  { icon: RefreshCw, label: "Evolve" },
  { icon: Shield, label: "Govern" },
  { icon: User, label: "Adopt" },
];

export function ManagedRun() {
  return (
    <Panel>
      <div className="flex h-full flex-col items-center justify-between gap-1.5 p-4">
        <Chip icon={Layers} title="Managed Run & Evolution" sub="Ongoing care" className="w-full" />
        <Chip icon={MessageCircle} title="Your Request" sub="one channel, one ticket" />

        <div
          className="w-full rounded-xl border p-2"
          style={{ borderColor: "rgba(255,255,255,0.1)" }}
        >
          <div className="mb-1.5 text-center text-[8px] uppercase tracking-[0.16em] text-[color:var(--vx-quiet)]">Team</div>
          <div className="grid grid-cols-3 gap-1.5">
            {TEAM.map((t) => {
              const Icon = t.icon;
              return (
                <div
                  key={t.label}
                  className="flex flex-col items-center gap-1 rounded-lg border py-2"
                  style={{
                    borderColor: t.on ? "var(--vz-line)" : "rgba(255,255,255,0.1)",
                    background: t.on ? "var(--vz-fill)" : "transparent",
                    boxShadow: t.on ? "0 0 12px var(--vz-glow)" : "none",
                  }}
                >
                  <Icon className="h-3.5 w-3.5" style={{ color: t.on ? NEON : "rgba(255,255,255,0.6)" }} />
                  <span className="text-[8px] text-[color:var(--vx-muted)]">{t.label}</span>
                  <span
                    className="h-1 w-1 rounded-full"
                    style={{ background: t.on ? "var(--vz-accent)" : "rgba(255,255,255,0.25)" }}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <Chip icon={Gauge} title="Your Platform, Evolving" />

        <div
          className="flex w-full items-center justify-between rounded-xl border px-2.5 py-2"
          style={{ borderColor: "rgba(255,255,255,0.1)" }}
        >
          {LOOP.map((l, i) => {
            const Icon = l.icon;
            return (
              <span
                key={l.label}
                // The loop cycles Operate → Evolve → Govern → Adopt, forever.
                className="amp-seq flex items-center gap-1.5"
                style={{ animationDelay: `${i * 0.5}s` }}
              >
                {i > 0 && <span className="mr-1.5 h-1 w-1 rounded-full bg-[color:var(--vx-fill-3)]" />}
                <Icon className="h-3 w-3" style={{ color: NEON }} />
                <span className="text-[8.5px] text-[color:var(--vx-muted)]">{l.label}</span>
              </span>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

