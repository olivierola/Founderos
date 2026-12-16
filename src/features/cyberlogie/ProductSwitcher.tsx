import { Link } from "react-router-dom";
import { CodeIcon, PencilRulerIcon, RobotIcon } from "@phosphor-icons/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";

/** Les outils de la suite Cyber. */
export const SUITE = [
  { key: "po", name: "Cyberpo", blurb: "Créer et orchestrer des agents", icon: RobotIcon, path: "" },
  { key: "logie", name: "Cyberlogie", blurb: "Construire des logiciels avec eux", icon: CodeIcon, path: "/logie" },
  { key: "build", name: "Cyberbuild", blurb: "Créer visuels, plans, schémas et 3D", icon: PencilRulerIcon, path: "/build" },
] as const;

/** La marque en tête du rail : elle ouvre le choix de l'outil de la suite. */
export function ProductSwitcher({ current, workspaceSlug, projectSlug }: { current: "po" | "logie" | "build"; workspaceSlug?: string; projectSlug?: string }) {
  const base = `/app/${workspaceSlug}/${projectSlug}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label="Changer d'outil de la suite Cyber"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white/12 text-white transition-colors hover:bg-white/20"
        >
          <Logo size={20} color="#ffffff" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="w-64">
        <DropdownMenuLabel className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Suite Cyber</DropdownMenuLabel>
        {SUITE.map((p) => (
          <DropdownMenuItem key={p.key} asChild>
            <Link to={`${base}${p.path}`} className={cn("flex items-start gap-3 py-2", p.key === current && "bg-accent")}>
              <p.icon className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-medium">{p.name}</span>
                <span className="block text-[12px] text-muted-foreground">{p.blurb}</span>
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
