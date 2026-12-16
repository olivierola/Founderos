import type { fr } from "./fr";

// English texts. Every key of fr.ts must exist here.
export const en: Record<keyof typeof fr, string> = {
  "nav.dashboard": "Dashboard",
  "nav.notes": "Notes",
  "nav.settings": "Settings",
  "nav.members": "Members",
  "nav.billing": "Billing",
  "nav.apiKeys": "API keys",
  "nav.admin": "Admin",
  "auth.signIn": "Sign in",
  "auth.signUp": "Create account",
  "auth.signOut": "Sign out",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.name": "Name",
  "home.title": "Your product, production-ready.",
  "home.subtitle": "Accounts, organizations, payments and API: all there. Only your business is left.",
  "home.cta": "Get started",
  "dashboard.welcome": "Hello {name}",
  "onboarding.title": "Create your organization",
  "billing.plan": "Current plan: {plan}",
  "billing.disabled": "Payments are not configured on this environment.",
};
