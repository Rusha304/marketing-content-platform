import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";

export type Db = SupabaseClient<Database>;
export type Role = Database["public"]["Enums"]["workspace_role"];

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run pnpm env:local.`);
  return value;
}

function connect(key: string): Db {
  return createClient<Database>(required("NEXT_PUBLIC_SUPABASE_URL"), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const anonClient = () =>
  connect(required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"));

export const serviceClient = () => connect(required("SUPABASE_SECRET_KEY"));

export interface TestUser {
  id: string;
  email: string;
  client: Db;
  password: string;
}

const created: string[] = [];

export async function createUser(label = "user"): Promise<TestUser> {
  const email = `${label}-${randomUUID()}@example.test`;
  const password = randomUUID();

  const result = await serviceClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (result.error) throw result.error;
  created.push(result.data.user.id);

  const client = anonClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;

  return { id: result.data.user.id, email, client, password };
}

/** A new sign-in for the same person: a second session, as on another device. */
export async function signInAgain(user: TestUser): Promise<Db> {
  const client = anonClient();
  const signedIn = await client.auth.signInWithPassword({ email: user.email, password: user.password });
  if (signedIn.error) throw signedIn.error;
  return client;
}

/** The id of the session a client is signed in with. */
export async function sessionOf(client: Db): Promise<string> {
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("not signed in");
  return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).session_id as string;
}

/** Deletes every user created in this file, and the workspaces they own. */
export async function deleteCreatedUsers() {
  const service = serviceClient();
  const users = created.splice(0);
  if (users.length === 0) return;

  const { data } = await service
    .from("workspace_members")
    .select("workspace_id")
    .in("user_id", users)
    .eq("role", "owner");
  const workspaces = [...new Set((data ?? []).map((row) => row.workspace_id))];
  if (workspaces.length > 0) {
    await service.from("workspaces").delete().in("id", workspaces);
  }
  for (const id of users) await service.auth.admin.deleteUser(id);
}

export async function createWorkspace(owner: TestUser, name = "Workspace", { pauseAfterWriting = false } = {}) {
  const { data, error } = await owner.client.rpc("create_workspace", {
    workspace_name: name,
  });
  if (error) throw error;
  // Tests run the pipeline straight through; the pause after writing (on for
  // real workspaces) has its own tests, which ask for it.
  if (!pauseAfterWriting) {
    const off = await serviceClient().from("workspaces").update({ review_written_posts: false }).eq("id", data);
    if (off.error) throw off.error;
  }
  return data;
}

export async function invite(owner: TestUser, ws: string, email: string, role: Role) {
  const { data, error } = await owner.client.rpc("invite_member", {
    ws,
    invitee_email: email,
    invitee_role: role,
  });
  if (error) throw error;
  const [row] = data;
  if (!row) throw new Error("invite_member returned nothing");
  return row;
}

export async function addMember(owner: TestUser, ws: string, member: TestUser, role: Role) {
  const { token } = await invite(owner, ws, member.email, role);
  const { error } = await member.client.rpc("accept_invitation", {
    invite_token: token,
  });
  if (error) throw error;
}

export async function memberId(ws: string, user: TestUser) {
  const { data, error } = await serviceClient()
    .from("workspace_members")
    .select("id")
    .eq("workspace_id", ws)
    .eq("user_id", user.id)
    .single();
  if (error) throw error;
  return data.id;
}
