FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/event-bus/package.json packages/event-bus/package.json
COPY packages/vcs-adapter/package.json packages/vcs-adapter/package.json

RUN pnpm install --filter @prismai/vcs-adapter... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/event-bus packages/event-bus
COPY packages/vcs-adapter packages/vcs-adapter

RUN pnpm --filter @prismai/vcs-adapter... build

CMD ["node", "packages/vcs-adapter/dist/index.js"]
