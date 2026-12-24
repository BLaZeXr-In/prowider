export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function getRequiredEnv(name: string, hint: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required environment variable "${name}". ${hint}`
    );
  }
  return value;
}

export function getDatabaseUrl(): string {
  return getRequiredEnv(
    "DATABASE_URL",
    "Set your PostgreSQL connection string in .env (see .env.example)."
  );
}

export function getDirectUrl(): string | undefined {
  const value = process.env.DIRECT_URL?.trim();
  return value || undefined;
}

export function getWebhookSecret(): string {
  return getRequiredEnv(
    "WEBHOOK_SECRET",
    "Set a strong random secret in .env to sign and verify payment webhooks (see .env.example)."
  );
}

export function getAdminTestToken(): string {
  return getRequiredEnv(
    "ADMIN_TEST_TOKEN",
    "Set a strong random token in .env to protect /test-tools and admin routes (see .env.example)."
  );
}

export function getAppUrl(): string {
  const value = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (value) {
    return value.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}
