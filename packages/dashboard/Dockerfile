FROM node:20-alpine AS build

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/dashboard/package.json packages/dashboard/package.json

RUN pnpm install --filter @prismai/dashboard... --no-frozen-lockfile

COPY packages/dashboard packages/dashboard

RUN pnpm --filter @prismai/dashboard... build

FROM nginx:1.27-alpine

COPY packages/dashboard/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/packages/dashboard/dist /usr/share/nginx/html

EXPOSE 80
