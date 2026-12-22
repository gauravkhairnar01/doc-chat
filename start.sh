#!/bin/sh
# Next.js UI on an internal port; the API listens on $PORT and proxies everything else to it.
PORT=3001 HOSTNAME=127.0.0.1 node web/server.js &
exec node server/dist/index.js
