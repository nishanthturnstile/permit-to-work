FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /build
ENV CI=true
RUN npm install --global --no-audit --no-fund pnpm@12.31.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/api-client/package.json packages/api-client/package.json
RUN pnpm install --frozen-lockfile --strict-peer-dependencies
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
RUN pnpm run check && pnpm run build
RUN pnpm --filter @ptw/api deploy --legacy --prod /runtime
RUN cp -R apps/web/dist /runtime/web

FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
LABEL org.opencontainers.image.source="https://github.com/nishanthturnstile/permit-to-work"
ENV NODE_ENV=production PTW_WEB_ROOT=/app/web
WORKDIR /app
COPY --from=build --chown=node:node /runtime/ ./
USER node
EXPOSE 3000
CMD ["node", "dist/start.js"]
