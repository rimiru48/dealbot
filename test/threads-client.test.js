import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { ThreadsClient } from "../src/services/threads.js";

test("ThreadsClient は親IMAGE投稿→ステータス確認→公開→返信reply_to_id投稿の2段階ツリーで実行する", async () => {
  const requests = [];
  const config = loadConfig({
    THREADS_ACCESS_TOKEN: "secret-threads-token",
    THREADS_CONTAINER_WAIT_MS: "0",
    THREADS_POLL_INTERVAL_MS: "0",
    THREADS_REPLY_DELAY_MS: "0",
  });

  const client = new ThreadsClient(config, {
    sleep: async () => {},
    fetchImpl: async (url, init = {}) => {
      requests.push({ url, method: init.method || "GET", body: init.body || "" });
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/me/threads")) {
        const params = new URLSearchParams(init.body);
        if (params.get("reply_to_id")) {
          return new Response(JSON.stringify({ id: "reply-container-1" }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "parent-container-1" }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/parent-container-1")) {
        return new Response(JSON.stringify({ status: "FINISHED" }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/reply-container-1")) {
        return new Response(JSON.stringify({ status: "FINISHED" }), { status: 200 });
      }
      if (parsed.pathname.endsWith("/me/threads_publish")) {
        const params = new URLSearchParams(init.body);
        const creationId = params.get("creation_id");
        return new Response(
          JSON.stringify({
            id: creationId === "parent-container-1" ? "parent-post-1" : "reply-post-1",
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    },
  });

  const result = await client.publishDealThread({
    parentText: "注目セール速報！\n\n#PR",
    imageUrl: "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=600&q=80",
    replyText: "詳細はこちら https://example.com\n#PR",
  });

  assert.equal(result.parentPostId, "parent-post-1");
  assert.equal(result.replyPostId, "reply-post-1");
  assert.equal(requests.length, 6);

  const parentParams = new URLSearchParams(requests[0].body);
  assert.equal(parentParams.get("media_type"), "IMAGE");
  assert.equal(parentParams.get("caption"), null); // Instagram用captionではない
  assert.ok(parentParams.get("text").includes("#PR"));

  const replyParams = new URLSearchParams(requests[3].body);
  assert.equal(replyParams.get("media_type"), "TEXT");
  assert.equal(replyParams.get("reply_to_id"), "parent-post-1");
});

test("ThreadsClient は threads_publish が HTTP 500 でも PUBLISHED 済みなら重複投稿せず成功扱いする", async () => {
  const config = loadConfig({
    THREADS_ACCESS_TOKEN: "secret-threads-token",
    THREADS_CONTAINER_WAIT_MS: "0",
    THREADS_POLL_INTERVAL_MS: "0",
  });

  const client = new ThreadsClient(config, {
    sleep: async () => {},
    fetchImpl: async (url) => {
      if (url.includes("/threads_publish")) {
        return new Response(JSON.stringify({ error: { message: "Internal error" } }), { status: 500 });
      }
      return new Response(JSON.stringify({ status: "PUBLISHED" }), { status: 200 });
    },
  });

  const publishedId = await client.publishContainer("container-500");
  assert.equal(publishedId, "container-500");
});

test("ThreadsClient は 500 バイト超過テキストを送信前にブロックする", async () => {
  const config = loadConfig({ THREADS_ACCESS_TOKEN: "secret-threads-token" });
  const client = new ThreadsClient(config, { fetchImpl: async () => { throw new Error("should not call"); } });

  await assert.rejects(
    () => client.createContainer({ mediaType: "TEXT", text: "🔥".repeat(130) }),
    /上限/
  );
});
