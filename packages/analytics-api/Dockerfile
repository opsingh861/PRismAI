FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/analytics-api/package.json packages/analytics-api/package.json

RUN pnpm install --filter @prismai/analytics-api... --no-frozen-lockfile

COPY packages/shared packages/shared
COPY packages/analytics-api packages/analytics-api

RUN pnpm --filter @prismai/analytics-api... build

EXPOSE 3004

CMD ["node", "packages/analytics-api/dist/index.js"]
