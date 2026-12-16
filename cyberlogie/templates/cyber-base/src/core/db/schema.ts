// NOYAU VERROUILLÉ. Les tables du socle. Les tables métier vont dans
// src/features/schema.ts (réexportées ici pour Drizzle).
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organization, user } from "./auth-schema";

export * from "./auth-schema";
export * from "../../features/schema";

/** L'abonnement d'une organisation (Stripe). Pas de ligne : plan gratuit. */
export const subscription = pgTable("subscription", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  plan: text("plan").notNull().default("free"),
  status: text("status").notNull().default("active"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  currentPeriodEnd: timestamp("current_period_end"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("subscription_org_uidx").on(t.organizationId)]);

/** Qui a fait quoi : chaque action sensible laisse une ligne. */
export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id"),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  target: text("target"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("audit_org_idx").on(t.organizationId, t.createdAt)]);

/** Les drapeaux de fonctionnalité : globaux, ou pour certaines organisations. */
export const featureFlag = pgTable("feature_flag", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  organizationIds: jsonb("organization_ids").$type<string[]>().default([]),
  description: text("description"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** La file des tâches de fond (e-mails, webhooks, traitements longs). */
export const job = pgTable("job", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().default({}),
  status: text("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  runAt: timestamp("run_at").defaultNow().notNull(),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("job_due_idx").on(t.status, t.runAt)]);

/** Les clés d'API d'une organisation : seule l'empreinte est gardée. */
export const apiKey = pgTable("api_key", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  lastUsedAt: timestamp("last_used_at"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("api_key_hash_uidx").on(t.hash)]);

/** Les webhooks sortants d'une organisation, signés HMAC. */
export const webhookEndpoint = pgTable("webhook_endpoint", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  secret: text("secret").notNull(),
  events: jsonb("events").$type<string[]>().default(["*"]),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Les fichiers déposés (le contenu est dans le stockage). */
export const file = pgTable("file", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  name: text("name").notNull(),
  contentType: text("content_type"),
  size: integer("size").notNull().default(0),
  uploadedBy: text("uploaded_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
