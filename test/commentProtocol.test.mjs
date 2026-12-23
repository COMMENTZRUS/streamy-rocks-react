import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  computeTargetHashAsync,
  encodeBase58,
} from "@commentzrus/protocol-sdk/browser";
import {
  COMMENT_SCHEMA,
  CommentProtocolClient,
  FALLBACK_COMMENT_PROTOCOL_ORIGIN,
  PROTOCOL_NAME,
  attachSignature,
  buildSignatureMessage,
  buildUnsignedComment,
  buildVideoCommentTarget,
  computeVideoTargetHash,
  createStreamyCommentClient,
  resolveCommentProtocolOrigin,
  verifyCommentLocally,
  verifyCommentSignature,
} from "../lib/commentProtocol.js";
import { isClaimableSolanaWallet, isValidSolanaAddress } from "../lib/revenue/splitter.js";

test("computes identical video target_hash across Node and browser SDK entrypoints", async () => {
  const target = buildVideoCommentTarget("vid_abc123", "streamy.rocks");
  assert.deepEqual(target, {
    type: "url",
    id: "https://streamy.rocks/watch/vid_abc123",
  });

  const nodeHash = computeVideoTargetHash("vid_abc123", "streamy.rocks");
  const browserHash = await computeTargetHashAsync(target.type, target.id);
  assert.match(nodeHash, /^[0-9a-f]{64}$/);
  assert.equal(nodeHash, browserHash);
});

test("resolveCommentProtocolOrigin enforces SSRF/origin validation via SDK", () => {
  assert.equal(
    resolveCommentProtocolOrigin("https://www.commentprotocol.com/"),
    "https://www.commentprotocol.com",
  );
  assert.equal(
    resolveCommentProtocolOrigin("http://169.254.169.254/latest/meta-data"),
    FALLBACK_COMMENT_PROTOCOL_ORIGIN,
  );
  assert.equal(
    resolveCommentProtocolOrigin("javascript:alert(1)"),
    FALLBACK_COMMENT_PROTOCOL_ORIGIN,
  );

  const client = createStreamyCommentClient("https://www.commentprotocol.com");
  assert.ok(client instanceof CommentProtocolClient);
});

test("builds, signs, and locally verifies a canonical comment via @commentzrus/protocol-sdk", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spkiDer = publicKey.export({ format: "der", type: "spki" });
  const rawPubkey = new Uint8Array(spkiDer.subarray(spkiDer.length - 32));
  const author = encodeBase58(rawPubkey);

  assert.equal(isValidSolanaAddress(author), true);
  assert.equal(isClaimableSolanaWallet(author), true);
  assert.equal(isValidSolanaAddress("11111111111111111111111111111111"), false);
  assert.equal(isValidSolanaAddress("not-a-solana-address"), false);

  const target = buildVideoCommentTarget("vid_sdk_check", "streamy.rocks");
  const unsigned = buildUnsignedComment({
    author,
    target,
    body: "Great 4K stream on Streamy!",
    client: "streamy-web",
  });
  assert.equal(unsigned.protocol, PROTOCOL_NAME);
  assert.equal(unsigned.schema, COMMENT_SCHEMA);
  assert.equal(unsigned.target_hash, computeVideoTargetHash("vid_sdk_check", "streamy.rocks"));

  const message = buildSignatureMessage(unsigned);
  const sigBytes = sign(null, Buffer.from(message, "utf8"), privateKey);
  const signed = attachSignature(unsigned, encodeBase58(new Uint8Array(sigBytes)));

  assert.equal(verifyCommentSignature(signed), true);

  const localRes = await verifyCommentLocally(
    {
      id: "cmt_test_1",
      body: signed.body,
      authorWallet: signed.author,
      parentId: signed.parent,
      targetHash: signed.target_hash,
      signature: signed.signature,
      nonce: signed.nonce,
      client: signed.client,
      signedCreatedAt: signed.created_at,
    },
    { expectedTargetHash: signed.target_hash },
  );
  assert.equal(localRes.status, "verified");
  assert.equal(localRes.sigValid, true);
  assert.equal(localRes.targetHashValid, true);
});
