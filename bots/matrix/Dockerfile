# syntax=docker/dockerfile:1
FROM node:22-slim

WORKDIR /app

# Install production dependencies first for better layer caching
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application source
COPY src ./src

# Prepare writable sync storage directory for non-root user
RUN mkdir -p /app/storage && chown -R node:node /app
USER node

ENV NODE_ENV=production
CMD ["node", "src/index.js"]
