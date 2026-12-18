FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
RUN pnpm install --filter @oysta/api...

COPY packages/shared packages/shared
COPY backend backend
RUN pnpm --filter @oysta/shared build && pnpm --filter @oysta/api build

EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
