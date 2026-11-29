const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { isUtf8 } = require("node:buffer");

const BACKLOG_BYTES = 1_000_000;
const CHUNK_BYTES = 64 * 1024;
// Keep raw bytes, including CRLF and incomplete tails. Offsets are
// byte positions, not JavaScript string lengths.
async function* iterateQueueLines(handle, start, end) {
  let position = start;
  let lineStart = start;
  let carry = Buffer.alloc(0);
  while (position < end) {
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, end - position));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
    if (!bytesRead) throw new Error("Queue changed while reading");
    position += bytesRead;
    const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead);
    let consumed = 0;
    let newline;
    while ((newline = data.indexOf(10, consumed)) !== -1) {
      const bytes = data.subarray(consumed, newline + 1);
      yield { bytes, start: lineStart, complete: true };
      lineStart += bytes.length;
      consumed = newline + 1;
    }
    carry = Buffer.from(data.subarray(consumed));
  }
  if (carry.length) yield { bytes: carry, start: lineStart, complete: false };
}

function snapshotKey(bytes) {
  if (!isUtf8(bytes)) return null;
  let row;
  try { row = JSON.parse(bytes.toString("utf8")); } catch { return null; }
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  // Preserve unknown control records even when they happen to carry a bucket.
  if (Object.hasOwn(row, "kind") || typeof row.hour_start !== "string" || !Number.isFinite(Date.parse(row.hour_start))) return null;
  const source = (typeof row.source === "string" ? row.source.trim().toLowerCase() : "") || "codex";
  const model = (typeof row.model === "string" ? row.model.trim() : "") || "unknown";
  return JSON.stringify([source, model, row.hour_start]);
}

// Caller holds sync.lock. Only rewrite pending snapshots; the legacy prefix and
// queue.state.json stay byte-for-byte unchanged across an atomic replacement.
async function compactPendingQueue({ queuePath, offset = 0, minPendingBytes = BACKLOG_BYTES }) {
  let input;
  let output;
  let temporary;
  try {
    input = await fs.open(queuePath, "r");
    const before = await input.stat();
    const pendingBytesBefore = Math.max(0, before.size - offset);
    const unchanged = { compacted: false, removedRecords: 0, pendingBytesBefore, pendingBytesAfter: pendingBytesBefore };
    if (!before.isFile() || !Number.isSafeInteger(offset) || offset < 0 || offset >= before.size || pendingBytesBefore < minPendingBytes) return unchanged;
    if (offset > 0) {
      const boundary = Buffer.alloc(1);
      await input.read(boundary, 0, 1, offset - 1);
      if (boundary[0] !== 10) return unchanged;
    }
    const latest = new Map();
    let removedRecords = 0;
    for await (const line of iterateQueueLines(input, offset, before.size)) {
      const snapshot = line.complete ? snapshotKey(line.bytes) : null;
      if (snapshot == null) continue;
      if (latest.has(snapshot)) removedRecords += 1;
      latest.set(snapshot, line.start);
    }
    if (!removedRecords) return unchanged;

    temporary = `${queuePath}.compact.${crypto.randomUUID()}`;
    output = await fs.open(temporary, "wx", before.mode & 0o777);
    await output.chmod(before.mode & 0o777);
    for (let position = 0; position < offset;) {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, offset - position));
      const { bytesRead } = await input.read(chunk, 0, chunk.length, position);
      if (!bytesRead) throw new Error("Queue changed while copying the legacy prefix");
      await output.writeFile(chunk.subarray(0, bytesRead));
      position += bytesRead;
    }
    let pendingBytesAfter = 0;
    for await (const line of iterateQueueLines(input, offset, before.size)) {
      const snapshot = line.complete ? snapshotKey(line.bytes) : null;
      if (snapshot != null && latest.get(snapshot) !== line.start) continue;
      await output.writeFile(line.bytes);
      pendingBytesAfter += line.bytes.length;
    }
    await output.sync();
    await output.close();
    output = null;
    // Windows cannot replace the destination while our read handle is open.
    await input.close();
    input = null;
    const current = await fs.stat(queuePath);
    if (current.ino !== before.ino || current.size !== before.size || current.mtimeMs !== before.mtimeMs) {
      throw new Error("Queue changed during pending compaction");
    }
    await fs.rename(temporary, queuePath);
    temporary = null;
    return { compacted: true, removedRecords, pendingBytesBefore, pendingBytesAfter };
  } catch (error) {
    if (error.code === "ENOENT" && !input && !temporary) return { compacted: false, removedRecords: 0, pendingBytesBefore: 0, pendingBytesAfter: 0 };
    throw error;
  } finally {
    await input?.close();
    await output?.close();
    if (temporary) await fs.unlink(temporary).catch(() => {});
  }
}

module.exports = { compactPendingQueue };
