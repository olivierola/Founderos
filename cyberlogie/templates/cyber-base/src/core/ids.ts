// NOYAU VERROUILLÉ. Identifiants et empreintes.
import { createHash, randomBytes } from "node:crypto";

export const newId = (prefix = "") => prefix + randomBytes(12).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
