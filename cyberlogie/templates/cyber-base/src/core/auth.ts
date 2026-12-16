// NOYAU VERROUILLÉ. L'authentification (Better Auth) : e-mail et mot de passe,
// organisations avec rôles (owner, admin, member) et invitations, rôle
// d'administrateur de la plateforme. Ouverte à la première utilisation.
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin, organization } from "better-auth/plugins";
import { getDb } from "./db";
import * as authSchema from "./db/auth-schema";
import { env } from "./env";
import { sendMail } from "./email";
import { audit } from "./audit";

function build() {
  const e = env();
  return betterAuth({
    appName: e.APP_NAME,
    baseURL: e.APP_URL,
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: (e.TRUSTED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
    database: drizzleAdapter(getDb(), { provider: "pg", schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      sendResetPassword: async ({ user, url }) => {
        await sendMail({ to: user.email, subject: "Réinitialiser votre mot de passe", text: `Pour choisir un nouveau mot de passe : ${url}` });
      },
    },
    plugins: [
      organization({
        allowUserToCreateOrganization: true,
        sendInvitationEmail: async ({ email, organization: org, inviter, id }) => {
          await sendMail({
            to: email,
            subject: `Invitation à rejoindre ${org.name}`,
            text: `${inviter.user.name} vous invite à rejoindre ${org.name} : ${e.APP_URL}/accept-invitation/${id}`,
          });
        },
      }),
      admin(),
      nextCookies(),
    ],
    databaseHooks: {
      user: { create: { after: async (u) => { await audit({ actorId: u.id, action: "user.signup", target: u.email }); } } },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof build>;

const g = globalThis as unknown as { __cyberAuth?: Auth };

export function getAuth(): Auth {
  g.__cyberAuth ??= build();
  return g.__cyberAuth;
}

/** Pour les tests : reconstruire après avoir changé la base. */
export function resetAuth() {
  g.__cyberAuth = undefined;
}
