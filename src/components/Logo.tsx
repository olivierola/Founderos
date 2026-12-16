import { cn } from "@/lib/utils";

/* Brand mark — the chevron drawn bare. Since the Hunar register (04/10/2026)
   it is monochrome, like the site's navbar logo: the navy ink on light
   grounds, white on dark ones (the app's top bar, the site's dark bands).
   Pass `color` for the dark case — BRAND_MARK_ON_DARK — or "currentColor"
   where the surrounding ink should decide. The artwork is a touch wider than
   tall, so `size` is read as its height and the width follows — squashing it
   into a square would deform the mark. */
const RATIO = 246 / 240;

/* The brand accent and its white. Since 10/12/2026 the violet at the end of
   the Swarm ramp, #3a2bff. */
export const BRAND_MARK = "#3a2bff";
export const BRAND_MARK_ON_DARK = "#ffffff";

/** Le nom de la suite, tel qu'on l'écrit (11/12/2026 : « Cyber », suite
    agentique dont Cyberpo est l'outil agents ; auparavant « Collabo », puis
    « Agent company » avant lui). */
export const BRAND_NAME = "Cyber";

/**
 * Le logotype « Cyber » (30/11/2026). En Inter, serré à −4 % comme les
 * titres, d'une seule pièce : le nom n'a plus deux mots à distinguer.
 * `size` est le corps du texte ; la couleur suit `color`, sinon l'encre autour.
 */
export function Wordmark({ className, size = 20, color }: { className?: string; size?: number; color?: string }) {
  return (
    <span
      className={cn("inline-flex items-baseline whitespace-nowrap leading-none", className)}
      style={{
        /* 30/11/2026 : Inter puis Plus Jakarta faisaient un nom sans caractère.
           Space Grotesk en 700, EN CAPITALES et légèrement espacé : ses « O »
           presque carrés et son « A » à sommet plat donnent au nom une lettre
           à lui, et la capitale est ce qui fait lire un logotype comme une
           marque plutôt que comme un mot. */
        fontFamily: "'Space Grotesk', 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif",
        fontSize: size,
        fontWeight: 700,
        textTransform: "uppercase",
        letterSpacing: "0.01em",
        fontOpticalSizing: "auto",
        color,
      }}
      aria-label={BRAND_NAME}
    >
      <span>{BRAND_NAME}</span>
    </span>
  );
}

/** Le symbole et le logotype, côte à côte. */
export function BrandLockup({ size = 20, color, className }: { size?: number; color?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)} style={{ color }}>
      <Logo size={Math.round(size * 0.95)} color={color ?? "currentColor"} />
      <Wordmark size={size} />
    </span>
  );
}

export function Logo({
  className,
  size = 36,
  color = BRAND_MARK,
}: {
  className?: string;
  size?: number;
  color?: string;
}) {
  return (
    <svg
      width={Math.round(size * RATIO)}
      height={size}
      viewBox="0 0 246 240"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      role="img"
      aria-label="Cyber"
    >
      <path
        d="M119.083 2.03953C121.068 -0.696592 125.151 -0.676387 127.108 2.07992C189.867 90.4781 229.025 187.592 245.345 232.765C247.233 237.99 240.811 241.35 237.407 236.959L127.077 94.6241C125.075 92.0417 121.175 92.0417 119.173 94.6241L8.24815 237.726C4.86677 242.088 -1.50121 238.781 0.321783 233.572C16.0061 188.75 54.5606 90.9785 119.083 2.03953Z"
        fill={color}
      />
      <path
        d="M118.665 145.285C120.466 141.505 125.837 141.48 127.673 145.242L159.322 210.094C161.352 214.253 157.128 218.7 152.87 216.887L125.108 205.067C123.842 204.528 122.411 204.534 121.15 205.084L94.3234 216.785C90.0827 218.635 85.8206 214.228 87.8104 210.052L118.665 145.285Z"
        fill={color}
      />
    </svg>
  );
}
