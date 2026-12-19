FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV PORT=3001
ENV DB_PATH=/app/data/tag-registry.db

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3001

CMD ["npm", "start"]
