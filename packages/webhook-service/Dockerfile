FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/event-bus/package.json packages/event-bus/package.json
COPY packages/webhook-service/package.json packages/webhook-service/package.json

RUN pnpm install --filter @prismai/webhook-service... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/event-bus packages/event-bus
COPY packages/webhook-service packages/webhook-service

RUN pnpm --filter @prismai/webhook-service... build

EXPOSE 3001

CMD ["node", "packages/webhook-service/dist/index.js"]
