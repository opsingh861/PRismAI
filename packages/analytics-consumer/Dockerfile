FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/event-bus/package.json packages/event-bus/package.json
COPY packages/analytics-consumer/package.json packages/analytics-consumer/package.json

RUN pnpm install --filter @prismai/analytics-consumer... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/event-bus packages/event-bus
COPY packages/analytics-consumer packages/analytics-consumer

RUN pnpm --filter @prismai/analytics-consumer... build

CMD ["node", "packages/analytics-consumer/dist/index.js"]
