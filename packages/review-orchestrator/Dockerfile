FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/event-bus/package.json packages/event-bus/package.json
COPY packages/review-orchestrator/package.json packages/review-orchestrator/package.json

RUN pnpm install --filter @prismai/review-orchestrator... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/event-bus packages/event-bus
COPY packages/review-orchestrator packages/review-orchestrator

RUN pnpm --filter @prismai/review-orchestrator... build

EXPOSE 9103

CMD ["node", "packages/review-orchestrator/dist/index.js"]
