import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useReducedMotion, type Variants } from "framer-motion";
import { cn } from "@/lib/utils";

// Le mouvement de Cyberlogie : court, doux, jamais décoratif. Une page qui
// arrive monte de quelques pixels, une liste se pose élément par élément, un
// chiffre qui change compte jusqu'à sa valeur. Tout s'éteint si le système
// demande moins d'animations.

const EASE = [0.22, 1, 0.36, 1] as const;

/** Une page, un panneau : apparaît en montant légèrement. Changer `id` rejoue l'entrée. */
export function Enter({ id, children, className, delay = 0 }: { id?: string; children: ReactNode; className?: string; delay?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.div key={id} className={className}
      initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE, delay }}>
      {children}
    </motion.div>
  );
}

const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.04, delayChildren: 0.02 } } };
const item: Variants = { hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE } } };

/** Une grille ou une liste dont les éléments se posent l'un après l'autre. */
export function Stagger({ children, className, as = "div" }: { children: ReactNode; className?: string; as?: "div" | "ul" | "ol" }) {
  const reduce = useReducedMotion();
  const Tag = motion[as];
  return <Tag className={className} variants={list} initial={reduce ? false : "hidden"} animate="show">{children}</Tag>;
}

export function StaggerItem({ children, className, as = "div" }: { children: ReactNode; className?: string; as?: "div" | "li" }) {
  const Tag = motion[as];
  return <Tag className={className} variants={item}>{children}</Tag>;
}

/** Un nombre qui compte jusqu'à sa valeur (et d'une valeur à l'autre ensuite). */
export function CountUp({ value, className, format = (n) => String(Math.round(n)) }: { value: number; className?: string; format?: (n: number) => string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const from = useRef(reduce ? value : 0);
  useEffect(() => {
    if (reduce) { setShown(value); return; }
    const controls = animate(from.current, value, { duration: 0.7, ease: EASE, onUpdate: (v) => setShown(v) });
    from.current = value;
    return () => controls.stop();
  }, [value, reduce]);
  return <span className={cn("tabular-nums", className)}>{format(shown)}</span>;
}

/** Un repère qui glisse d'un onglet à l'autre (même `id` dans un groupe). */
export function Glide({ id, className }: { id: string; className?: string }) {
  return <motion.span layoutId={id} className={cn("absolute inset-0 -z-10", className)} transition={{ type: "spring", stiffness: 520, damping: 40 }} />;
}

/** Une valeur qui vient de changer s'éclaire un instant. */
export function useFlash(value: unknown, ms = 1200) {
  const [on, setOn] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setOn(true);
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return on;
}
