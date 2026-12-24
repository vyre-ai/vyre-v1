// The https front of the trial: what Railway's edge does for the real service. Passes every request on to the service.
import { createServer } from "node:https";
import { request } from "node:http";
import { readFileSync } from "node:fs";

createServer({ cert: readFileSync("/tls/server.pem"), key: readFileSync("/tls/server.key") }, (req, res) => {
  const up = request({ host: "svc", port: 8787, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => {
    res.writeHead(502);
    res.end();
  });
  req.pipe(up);
}).listen(443);
