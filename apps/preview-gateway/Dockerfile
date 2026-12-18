# Build context: repository root
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json* ./
COPY apps/preview-gateway/package.json apps/preview-gateway/
RUN npm install --workspace @appforge/preview-gateway --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY apps/preview-gateway apps/preview-gateway
RUN npm run build -w @appforge/preview-gateway

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/preview-gateway/dist ./dist
EXPOSE 8080
CMD ["node", "dist/index.js"]
