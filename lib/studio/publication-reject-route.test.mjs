// « Refuser » on a proposed post (Salif, 2026-12-30): the PATCH route, with the database mocked.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const state = (globalThis.__rejectRouteTest = { role: "founder", row: null, updates: [], updateError: null });

globalThis.__rejectRouteDb = {
  from() {
    let update = null;
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      update(values) {
        update = values;
        state.updates.push(values);
        return query;
      },
      maybeSingle: () => Promise.resolve({ data: state.row, error: null }),
      then(resolve, reject) {
        const out = state.updateError ? { data: null, error: state.updateError } : { data: [{ ...state.row, ...update }], error: null };
        return Promise.resolve(out).then(resolve, reject);
      },
    };
    return query;
  },
};

const unused = (names) => names.map((n) => `export const ${n} = () => { throw new Error('${n} not expected'); };`).join("\n");
const mocks = {
  "next/server": "export const NextResponse = Response; export const after = () => { throw new Error('nothing may be published'); };",
  "@/lib/api-helpers": "export const cors = (r) => r; export const corsOptions = () => new Response(); export const errorResponse = (error, status) => Response.json({ error }, { status });",
  "@/lib/api-auth": "export const getStaffOrFounder = async () => ({ id: 'user-1' });",
  "@/lib/supabase-admin": "export const supabaseAdmin = globalThis.__rejectRouteDb;",
  "@/lib/studio/final-videos-server": unused(["moveFinalVideoIfPublished"]),
  "@/lib/studio/publishing-server": `
    export const PUBLICATION_COLUMNS = '*';
    export const roleOf = () => globalThis.__rejectRouteTest.role;
    export const toDtos = async (rows) => rows;
    ${unused(["approvalProblems", "parsePostInput", "runPublishingWorker", "videoDurationOf"])}`,
  "@/lib/social/tiktok-settings-server": unused(["creatorInfoNow", "saveTikTokSettings", "tiktokDemo", "tiktokPanelRequired"]),
};
registerHooks({
  resolve(specifier, context, next) {
    if (mocks[specifier]) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier.startsWith("@/")) return { url: new URL(`${specifier.slice(2)}.ts`, root).href, shortCircuit: true };
    return next(specifier, context);
  },
});
const { PATCH } = await import("../../app/api/admin/studio/publications/[id]/route.ts");

async function send(body, { role = "founder", status = "a_valider", updateError = null } = {}) {
  Object.assign(state, { role, updateError, updates: [], row: { id: "post-1", status, claimed_at: null, networks: ["facebook"], results: {} } });
  const req = new Request("https://x/api", { method: "PATCH", body: JSON.stringify(body) });
  const res = await PATCH(req, { params: Promise.resolve({ id: "post-1" }) });
  return { status: res.status, body: await res.json() };
}

test("a founder refuses with a reason; the post is not « À corriger »", async () => {
  const res = await send({ action: "reject", comment: "Bien déjà vendu — merci" });
  assert.equal(res.status, 200);
  const { updated_at, ...update } = state.updates[0];
  assert.ok(updated_at);
  assert.deepEqual(update, {
    status: "refuse",
    approved_by: null,
    approved_at: null,
    returned_by: "user-1",
    returned_at: null,
    review_comment: "Bien déjà vendu, merci",
    review_tags: [],
  });
});

test("no reason is needed", async () => {
  assert.equal((await send({ action: "reject", comment: "" })).status, 200);
  assert.equal(state.updates[0].review_comment, null);
});

test("staff cannot refuse, and a validated post cannot be refused", async () => {
  assert.equal((await send({ action: "reject" }, { role: "staff" })).status, 403);
  assert.equal((await send({ action: "reject" }, { status: "valide" })).status, 403);
  assert.equal(state.updates.length, 0);
});

test("a refused post accepts nothing but « Remettre à valider », by a founder", async () => {
  for (const body of [{ action: "approve" }, { action: "submit" }, { caption: "Autre texte" }]) {
    assert.equal((await send(body, { status: "refuse" })).status, 409);
    assert.equal(state.updates.length, 0);
  }
  assert.equal((await send({ action: "unreject" }, { status: "refuse", role: "staff" })).status, 403);
  assert.equal((await send({ action: "unreject" }, { status: "refuse" })).status, 200);
  assert.equal(state.updates[0].status, "a_valider");
});

test("before migration 123 the answer says what is missing", async () => {
  const log = console.error;
  console.error = () => {};
  try {
    const res = await send({ action: "reject" }, { updateError: { code: "23514" } });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /migration 123/);
  } finally {
    console.error = log;
  }
});
