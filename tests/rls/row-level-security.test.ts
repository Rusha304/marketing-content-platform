import { describe, expect, it } from "vitest";
import { inRolledBackTransaction } from "./database";

const BROWSER_ROLES = ["anon", "authenticated"] as const;

describe("every table in the public schema", () => {
  it("has row-level security enabled", () =>
    inRolledBackTransaction(async (db) => {
      const { rows } = await db.query(
        `select relname from pg_class
         where relnamespace = 'public'::regnamespace
           and relkind in ('r', 'p') and not relrowsecurity`,
      );
      expect(rows).toEqual([]);
    }));

  it("cannot be truncated by a browser role, which row-level security would not stop", () =>
    inRolledBackTransaction(async (db) => {
      const { rows } = await db.query(
        `select c.relname, r.rolname from pg_class c
         cross join pg_roles r
         where c.relnamespace = 'public'::regnamespace
           and c.relkind in ('r', 'p')
           and r.rolname in ('anon', 'authenticated')
           and has_table_privilege(r.oid, c.oid, 'truncate')`,
      );
      expect(rows).toEqual([]);
    }));
});

// Grants normally stop browser roles first. Granting everything here leaves
// row-level security as the only thing between the role and the row.
describe.each(BROWSER_ROLES)("workspaces with full grants, as a non-member %s", (role) => {
  const asRole = (body: Parameters<typeof inRolledBackTransaction>[0]) =>
    inRolledBackTransaction(async (db) => {
      await db.query("insert into public.workspaces (name) values ('Private')");
      await db.query(`grant all on public.workspaces to ${role}`);
      await db.query(`set local role ${role}`);
      await body(db);
    });

  it("reads no rows", () =>
    asRole(async (db) => {
      const { rows } = await db.query("select id from public.workspaces");
      expect(rows).toEqual([]);
    }));

  it("cannot insert", () =>
    asRole(async (db) => {
      await expect(
        db.query("insert into public.workspaces (name) values ('Intruder')"),
      ).rejects.toThrow("violates row-level security policy");
    }));

  it("updates and deletes no rows", () =>
    asRole(async (db) => {
      const updated = await db.query("update public.workspaces set name = 'X'");
      const deleted = await db.query("delete from public.workspaces");
      expect([updated.rowCount, deleted.rowCount]).toEqual([0, 0]);
    }));
});

describe("functions", () => {
  it("that run with owner rights all pin their search path", () =>
    inRolledBackTransaction(async (db) => {
      const { rows } = await db.query(
        `select p.oid::regprocedure::text as fn from pg_proc p
         where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
           and p.prosecdef
           and not exists (
             select 1 from unnest(coalesce(p.proconfig, '{}')) c
             where c like 'search_path=%'
           )`,
      );
      expect(rows).toEqual([]);
    }));

  it("are not callable by signed-out visitors, except the health check and Meta's callbacks", () =>
    inRolledBackTransaction(async (db) => {
      const { rows } = await db.query(
        `select p.oid::regprocedure::text as fn from pg_proc p
         where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
           and has_function_privilege('anon', p.oid, 'execute')
         order by 1`,
      );
      // Meta's callbacks arrive without a session: they can only leave a request for the job runner to verify.
      // The local demo sign-in screen lists its accounts and turns them off before anyone signs in; it acts only
      // on demo identities, which only a local seed or a test creates, so on a hosted database it does nothing.
      expect(rows).toEqual([
        { fn: "demo_identity_list()" },
        { fn: "receive_meta_revocation(text,text,text)" },
        { fn: "schema_ready()" },
        { fn: "set_demo_identity_disabled(text,boolean)" },
      ]);
    }));

  it("in the private schema are not exposed through the Data API", () =>
    inRolledBackTransaction(async (db) => {
      const { rows } = await db.query(
        "select has_schema_privilege('anon', 'private', 'usage') as anon",
      );
      expect(rows).toEqual([{ anon: false }]);
    }));
});

describe.each(BROWSER_ROLES)("objects created later, as %s", (role) => {
  it("start out unreachable", () =>
    inRolledBackTransaction(async (db) => {
      await db.query(`
        create table public.later_table (id bigint generated always as identity);
        create sequence public.later_sequence;
        create function public.later_function() returns int
          language sql as 'select 1';
      `);
      const { rows } = await db.query(
        `select
           has_table_privilege($1, 'public.later_table',
             'select, insert, update, delete, truncate, references, trigger') as "table",
           has_sequence_privilege($1, 'public.later_sequence',
             'usage, select, update') as "sequence",
           has_function_privilege($1, 'public.later_function()', 'execute') as "function"`,
        [role],
      );
      expect(rows).toEqual([{ table: false, sequence: false, function: false }]);
    }));
});

describe("an invitation", () => {
  it("cannot be accepted by an account whose email is not confirmed", () =>
    inRolledBackTransaction(async (db) => {
      const insertUser = (confirmed: boolean) =>
        db.query<{ id: string; email: string }>(
          `insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at)
           values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
                   'authenticated', 'authenticated',
                   gen_random_uuid() || '@example.test', $1)
           returning id, email`,
          [confirmed ? new Date() : null],
        );
      const owner = (await insertUser(true)).rows[0];
      const unconfirmed = (await insertUser(false)).rows[0];
      if (!owner || !unconfirmed) throw new Error("users were not created");

      // Membership checks need a live session, as a real sign-in has.
      const sessions = new Map<string, string>();
      for (const user of [owner, unconfirmed]) {
        const session = await db.query<{ id: string }>(
          "insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), $1, now(), now()) returning id",
          [user.id],
        );
        sessions.set(user.id, session.rows[0]!.id);
      }
      const actAs = (id: string) =>
        db.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: id, role: "authenticated", session_id: sessions.get(id) }),
        ]);

      await db.query("set local role authenticated");
      await actAs(owner.id);
      const ws = (await db.query<{ ws: string }>("select public.create_workspace('Probe') as ws"))
        .rows[0]?.ws;
      const token = (
        await db.query<{ token: string }>(
          "select token from public.invite_member($1, $2, 'editor')",
          [ws, unconfirmed.email],
        )
      ).rows[0]?.token;

      await actAs(unconfirmed.id);
      await expect(db.query("select public.accept_invitation($1)", [token])).rejects.toThrow(
        "invalid_invitation",
      );
    }));
});
