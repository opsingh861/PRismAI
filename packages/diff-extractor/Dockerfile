FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/event-bus/package.json packages/event-bus/package.json
COPY packages/diff-extractor/package.json packages/diff-extractor/package.json

RUN pnpm install --filter @prismai/diff-extractor... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/event-bus packages/event-bus
COPY packages/diff-extractor packages/diff-extractor

RUN pnpm --filter @prismai/diff-extractor... build

CMD ["node", "packages/diff-extractor/dist/index.js"]
