import { NavLink, useLocation, useParams } from "react-router-dom";
import { findModule, itemsInGroup, moduleGroups, type SubNavItem } from "@/lib/navigation";

import { navIcon, navIconWeight, navItem, navSection } from "./navStyles";
import { ChatConversationsItem } from "./ChatConversationsItem";
import { AccordionNavItem } from "./AccordionNavItem";
import { useMemo, type ReactNode } from "react";

// La grammaire des tableaux de service (navStyles) : posée sur le fond, sans
// cadre ni filet, la ligne active en voile violet.
const linkClass = ({ isActive }: { isActive: boolean }) => navItem(isActive);

/** Le contenu d'un lien de la barre : son icône (pleine quand il est actif) et
 *  son libellé. */
function linkBody(icon: SubNavItem["icon"] | undefined, label: ReactNode) {
  const Icon = icon;
  return ({ isActive }: { isActive: boolean }) => (
    <>
      {Icon && <Icon weight={navIconWeight(isActive)} className={navIcon(isActive)} />}
      <span className="truncate">{label}</span>
    </>
  );
}

/** La colonne de la barre secondaire : posée sur le fond, titrée comme
 *  l'en-tête d'un panneau de service. */
function SidebarColumn({ title, children, footer }: { title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <aside className="sd-nav-panel flex h-full w-56 shrink-0 flex-col">
      <div className="flex h-10 shrink-0 items-center px-4 pt-1">
        <div className="min-w-0 truncate text-[14px] font-semibold tracking-tight text-foreground">{title}</div>
      </div>
      <nav className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-2 pb-2">{children}</nav>
      {footer}
    </aside>
  );
}

export function SecondarySidebar() {
  const { workspaceSlug = "default", projectSlug = "default" } = useParams();
  const location = useLocation();

  // Match the module from the exact path segment: /app/:ws/:proj/<module>/<sub>
  const segments = location.pathname.split("/").filter(Boolean);
  const appIdx = segments.indexOf("app");
  const moduleSlug = appIdx >= 0 ? segments[appIdx + 3] : undefined;
  const base = `/app/${workspaceSlug}/${projectSlug}`;

  // AI HQ is a single full-width dashboard — no second sidebar.
  if (moduleSlug === "hq") return null;

  // Le constructeur d'agent public n'est plus qu'une redirection : pas de barre.
  if (moduleSlug === "agent" && segments[appIdx + 4] === "builder") return null;

  // Un module inconnu (ou éteint, comme le CRM) n'a pas de barre secondaire.
  const module = moduleSlug ? findModule(moduleSlug) : undefined;

  // Group children by parent slug. Top-level items = those without a parent.
  const childrenByParent = useMemo(() => {
    const m = new Map<string, SubNavItem[]>();
    if (!module) return m;
    module.subItems.forEach((s) => {
      if (s.parent) {
        const arr = m.get(s.parent) ?? [];
        arr.push(s);
        m.set(s.parent, arr);
      }
    });
    return m;
  }, [module]);

  if (!module) return null;

  // ── Groups-as-tabs mode (SaaS Analytics): the sidebar lists groups; each
  // group links to its first item, and a horizontal SubTabBar (rendered by the
  // page chrome) shows the items within the active group. ──
  if (module.groupsAsTabs) {
    const groups = moduleGroups(module);
    // Single-group module (the split AI-control modules): the tabs live in the
    // Topbar (SubTabBar), so a left rail listing one group is redundant — hide it.
    if (groups.length <= 1) return null;
    const activeSlug = segments[appIdx + 4];
    const activeGroup = groups.find((g) =>
      itemsInGroup(module, g).some((it) => it.slug === activeSlug),
    );
    return (
      <SidebarColumn title={module.label}>
        <div className="space-y-0.5">
          {groups.map((g) => {
            const items = itemsInGroup(module, g);
            const first = items[0];
            if (!first) return null;
            const isActive = g === activeGroup;
            return (
              <NavLink key={g} to={`${base}/${module.slug}/${first.slug}`} className={navItem(isActive, "justify-between")}>
                <span className="min-w-0 truncate">{g}</span>
                {items.length > 1 && (
                  <span className="ml-2 shrink-0 text-[12px] tabular-nums text-muted-foreground">{items.length}</span>
                )}
              </NavLink>
            );
          })}
        </div>
      </SidebarColumn>
    );
  }

  const topLevel = module.subItems.filter((s) => !s.parent);

  return (
    <SidebarColumn title={module.label}>
      <div className="space-y-0.5">
        {topLevel.map((sub, i) => {
          const to = `${base}/${module.slug}/${sub.slug}`;
          const prevGroup = i > 0 ? topLevel[i - 1].group : undefined;
          const showDivider = sub.group && sub.group !== prevGroup;
          const kids = childrenByParent.get(sub.slug);

          const node = (() => {
            if ((module.slug === "ai" || module.slug === "agent") && sub.slug === "chat") {
              return <ChatConversationsItem key={sub.slug} to={to} label={sub.label} />;
            }
            if (kids && kids.length > 0) {
              return (
                <AccordionNavItem
                  key={sub.slug}
                  parentTo={to}
                  parentLabel={sub.label}
                  items={kids}
                  childBase={`${base}/${module.slug}/`}
                />
              );
            }
            return (
              <NavLink key={sub.slug} to={to} className={linkClass}>
                {linkBody(sub.icon, sub.label)}
              </NavLink>
            );
          })();

          if (!showDivider) return node;
          return (
            <div key={sub.slug + "-grouped"}>
              <div className={navSection(i === 0)}>{sub.group}</div>
              {node}
            </div>
          );
        })}
      </div>
    </SidebarColumn>
  );
}

