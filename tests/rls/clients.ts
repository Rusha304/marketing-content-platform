import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run pnpm env:local.`);
  return value;
}

function connect(key: string) {
  return createClient<Database>(required("NEXT_PUBLIC_SUPABASE_URL"), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const anonClient = () =>
  connect(required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"));

export const serviceClient = () => connect(required("SUPABASE_SECRET_KEY"));

export async function createUser() {
  const email = `${randomUUID()}@example.test`;
  const password = randomUUID();

  const created = await serviceClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (created.error) throw created.error;

  const client = anonClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;

  return { id: created.data.user.id, client };
}
