import Link from "next/link";
import { PLANS } from "@/core/billing/plans";
import { getT } from "@/core/i18n";

export const dynamic = "force-dynamic";

export default async function Home() {
  const t = await getT();
  return (
    <main className="mx-auto max-w-4xl px-6 py-20">
      <h1 className="text-4xl font-semibold tracking-tight">{t("home.title")}</h1>
      <p className="mt-4 max-w-xl text-zinc-600">{t("home.subtitle")}</p>
      <div className="mt-8 flex gap-3">
        <Link href="/sign-up" className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white">{t("home.cta")}</Link>
        <Link href="/sign-in" className="rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium">{t("auth.signIn")}</Link>
      </div>
      <div className="mt-16 grid gap-4 sm:grid-cols-3">
        {Object.values(PLANS).map((p) => (
          <div key={p.id} className="rounded-lg border border-zinc-200 bg-white p-5">
            <div className="text-sm font-semibold">{p.name}</div>
            <div className="mt-2 text-2xl font-semibold">{p.priceMonthly} €<span className="text-sm font-normal text-zinc-500"> / mois</span></div>
            <ul className="mt-3 space-y-1 text-sm text-zinc-600">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        ))}
      </div>
    </main>
  );
}
