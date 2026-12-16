// Les actions des fonctionnalités et les rôles qui les permettent.
export const featurePermissions = {
  "notes.create": ["owner", "admin", "member"],
  "notes.delete": ["owner", "admin"],
} as const;
