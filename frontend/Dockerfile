FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY frontend/package.json frontend/
RUN pnpm install --filter @oysta/web...

COPY packages/shared packages/shared
COPY packages/ui packages/ui
COPY frontend frontend
RUN pnpm --filter @oysta/shared build && pnpm --filter @oysta/ui build && pnpm --filter @oysta/web build

EXPOSE 3000
CMD ["pnpm", "--filter", "@oysta/web", "start"]
