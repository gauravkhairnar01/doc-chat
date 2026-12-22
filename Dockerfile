# One container: Express API (public port) + Next.js UI (internal, proxied by Express)
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-slim AS server
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci
COPY server/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production WEB_INTERNAL_URL=http://127.0.0.1:3001
COPY --from=server /app/server/dist ./server/dist
COPY --from=server /app/server/node_modules ./server/node_modules
COPY --from=server /app/server/package.json ./server/package.json
COPY --from=web /app/web/.next/standalone ./web
COPY --from=web /app/web/.next/static ./web/.next/static
COPY --from=web /app/web/public ./web/public
COPY start.sh ./
RUN chmod +x start.sh
EXPOSE 10000
CMD ["./start.sh"]
