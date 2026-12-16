"use client";
// NOYAU VERROUILLÉ. Le client d'authentification des composants React.
import { createAuthClient } from "better-auth/react";
import { adminClient, organizationClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({ plugins: [organizationClient(), adminClient()] });
