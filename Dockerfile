FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
USER node
ENTRYPOINT ["node", "server/index.js"]
