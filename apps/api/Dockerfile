# Build context: repository root
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/
RUN npm install --workspace @appforge/api --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY apps/api apps/api
RUN npm run build -w @appforge/api

FROM node:22-alpine
RUN apk add --no-cache git
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/drizzle ./drizzle
COPY --from=build /repo/apps/api/package.json ./
COPY templates /templates
ENV TEMPLATES_DIR=/templates WORKSPACES_DIR=/data/workspaces
EXPOSE 4000
CMD ["node", "dist/server.js"]
