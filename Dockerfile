FROM node:22-alpine

WORKDIR /app

COPY package.json server.mjs ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=3456
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

EXPOSE 3456

CMD ["node", "server.mjs"]
