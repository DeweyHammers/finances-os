/**
 * serve.ts — the cloud job behind a plain HTTP server on this PC, for tests
 * and for trying the whole path by hand (serve-local.ts). It is the same
 * `handleRequest` the Worker runs; only the wrapping differs.
 *
 * Every request is also written down (`seen`), so a test can prove what was
 * — and what was never — sent to the job.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { handleRequest, type JobDeps } from "../src/job";

export interface SeenRequest {
  method: string;
  path: string;
  /** The headers, as one JSON text (to search for a secret in). */
  headers: string;
  body: string;
}

export interface ServedJob {
  /** `http://127.0.0.1:<port>` */
  url: string;
  seen: SeenRequest[];
  close(): Promise<void>;
}

export function serveJob(deps: JobDeps, port = 0): Promise<ServedJob> {
  const seen: SeenRequest[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    seen.push({ method: req.method ?? "", path: req.url ?? "", headers: JSON.stringify(req.headers), body });
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
      const address = server.address() as AddressInfo;
      const request = new Request(`http://127.0.0.1:${address.port}${req.url}`, { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" ? undefined : body });
      const response = await handleRequest(deps, request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(String(error));
    }
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        seen,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}
