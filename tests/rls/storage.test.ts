import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { limits } from "@/lib/config";
import {
  addMember,
  createUser,
  createWorkspace,
  deleteCreatedUsers,
  type TestUser,
} from "./clients";
import { inRolledBackTransaction } from "./database";

let alice: TestUser; // owner of A
let bob: TestUser; // owner of B
let editor: TestUser;
let reviewer: TestUser;
let a: string;
let b: string;

const PDF = new Blob(["%PDF-1.4\n%test\n"], { type: "application/pdf" });
const WEBP = new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: "image/webp" });

async function prepare(user: TestUser, ws: string, name = "brochure.pdf", mime = "application/pdf") {
  const { data, error } = await user.client.rpc("create_file_source", {
    ws,
    source_role: "fact_source",
    file_name: name,
    file_mime: mime,
    file_size: PDF.size,
  });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error("no source");
  return row;
}

async function upload(user: TestUser, bucket: string, path: string, body: Blob) {
  const signed = await user.client.storage.from(bucket).createSignedUploadUrl(path);
  if (signed.error) return { error: signed.error };
  return user.client.storage.from(bucket).uploadToSignedUrl(path, signed.data.token, body);
}

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("alice"),
    createUser("bob"),
    createUser("editor"),
    createUser("reviewer"),
  ]);
  a = await createWorkspace(alice, "Workspace A");
  b = await createWorkspace(bob, "Workspace B");
  await addMember(alice, a, editor, "editor");
  await addMember(alice, a, reviewer, "reviewer");
});

afterAll(deleteCreatedUsers);

describe("uploading", () => {
  it("works for an editor at the path the database prepared", async () => {
    const { storage_path } = await prepare(editor, a);
    const { error } = await upload(editor, "sources", storage_path, PDF);
    expect(error).toBeNull();
  });

  it("is refused at any other path in the workspace", async () => {
    const { error } = await upload(editor, "sources", `${a}/made-up/brochure.pdf`, PDF);
    expect(error).not.toBeNull();
  });

  it("is refused in another workspace, even at a prepared path", async () => {
    const theirs = await prepare(bob, b);
    const { error } = await upload(alice, "sources", theirs.storage_path, PDF);
    expect(error).not.toBeNull();
  });

  it("is refused for a reviewer", async () => {
    const { storage_path } = await prepare(editor, a, "for-reviewer.pdf");
    const { error } = await upload(reviewer, "sources", storage_path, PDF);
    expect(error).not.toBeNull();
  });

  it("is refused once the upload has been marked finished", async () => {
    const { source_id, storage_path } = await prepare(editor, a, "finished.pdf");
    expect((await upload(editor, "sources", storage_path, PDF)).error).toBeNull();
    await editor.client.rpc("finish_upload", { source: source_id });
    const again = await editor.client.storage.from("sources").createSignedUploadUrl(storage_path);
    expect(again.error).not.toBeNull();
  });

  it("allows video keyframes only for a video source", async () => {
    const video = await prepare(editor, a, "clip.mp4", "video/mp4");
    const frame = `${a}/${video.source_id}/frame-0.webp`;
    expect((await upload(editor, "assets", frame, WEBP)).error).toBeNull();

    const pdf = await prepare(editor, a, "not-a-video.pdf");
    const wrong = `${a}/${pdf.source_id}/frame-0.webp`;
    expect((await upload(editor, "assets", wrong, WEBP)).error).not.toBeNull();
    const odd = `${a}/${video.source_id}/anything.webp`;
    expect((await upload(editor, "assets", odd, WEBP)).error).not.toBeNull();
    // Five keyframes at most: frame-0 to frame-4.
    const sixth = `${a}/${video.source_id}/frame-5.webp`;
    expect((await upload(editor, "assets", sixth, WEBP)).error).not.toBeNull();
  });
});

describe("reading and deleting", () => {
  let path: string;

  beforeAll(async () => {
    const prepared = await prepare(editor, a, "shared.pdf");
    path = prepared.storage_path;
    const { error } = await upload(editor, "sources", path, PDF);
    if (error) throw error;
  });

  it("lets every member of the workspace read the file", async () => {
    const download = await reviewer.client.storage.from("sources").download(path);
    expect(download.error).toBeNull();
    expect(await download.data?.text()).toContain("%PDF");
    const signed = await reviewer.client.storage.from("sources").createSignedUrl(path, 60);
    expect(signed.error).toBeNull();
  });

  it("keeps the file from another workspace, including signed links", async () => {
    const download = await bob.client.storage.from("sources").download(path);
    expect(download.error).not.toBeNull();
    const signed = await bob.client.storage.from("sources").createSignedUrl(path, 60);
    expect(signed.error).not.toBeNull();
    const listed = await bob.client.storage.from("sources").list(a);
    expect(listed.data ?? []).toEqual([]);
  });

  it("does not let anyone delete it, editors and owners included", async () => {
    // Files are removed only by the job runner, so an old upload token can
    // never put new bytes where checked ones were.
    for (const user of [bob, reviewer, editor, alice]) {
      await user.client.storage.from("sources").remove([path]);
    }
    const still = await editor.client.storage.from("sources").download(path);
    expect(still.error).toBeNull();
  });
});

describe("the storage quota", () => {
  it("is the same in the database as in the app's settings", async () => {
    await inRolledBackTransaction(async (pg) => {
      const { rows } = await pg.query<{ bytes: string }>("select private.storage_limit() as bytes");
      expect(Number(rows[0]?.bytes)).toBe(limits.workspaceStorageBytes);
    });
  });
});
