import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import { env } from "../config";
import { workspaceDir } from "./workspace";

/**
 * Workspace snapshots to S3/R2. The host workspace (with its .git history) is
 * archived when a sandbox goes idle, so a project can be restored on any node
 * — the API and workers stay stateless.
 */
const enabled = Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);

const s3 = enabled
  ? new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: Boolean(env.S3_ENDPOINT),
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID!,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      },
    })
  : null;

const keyFor = (projectId: string) => `snapshots/${projectId}/latest.tgz`;

export async function snapshotWorkspace(projectId: string): Promise<boolean> {
  if (!s3) return false;
  const dir = workspaceDir(projectId);
  if (!fs.existsSync(dir)) return false;
  const chunks: Buffer[] = [];
  const stream = tar.c(
    { gzip: true, cwd: dir, portable: true, filter: (p) => !/(^|\/)(node_modules|dist)(\/|$)/.test(p) },
    ["."],
  );
  for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
  await s3.send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: keyFor(projectId),
      Body: Buffer.concat(chunks),
      ContentType: "application/gzip",
    }),
  );
  return true;
}

/** Restore a workspace from the latest snapshot if it is missing on this node. */
export async function restoreWorkspaceIfMissing(projectId: string): Promise<boolean> {
  const dir = workspaceDir(projectId);
  if (fs.existsSync(dir) || !s3) return false;
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: keyFor(projectId) }));
    if (!obj.Body) return false;
    await fsp.mkdir(dir, { recursive: true });
    await pipeline(obj.Body as Readable, tar.x({ cwd: dir }));
    return true;
  } catch {
    return false;
  }
}
