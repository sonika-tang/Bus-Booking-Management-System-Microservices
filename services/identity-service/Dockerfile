# Same pattern for all four services; only the port differs.
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install production dependencies first, so Docker reuses this layer when only code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

# Run as the unprivileged "node" user that the base image provides.
USER node

EXPOSE 3001
CMD ["node", "src/server.js"]
