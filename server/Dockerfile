# Build from the repository root: docker build -f server/Dockerfile -t tabdecay-sync .
FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY shared ./shared
COPY server ./server
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=8787 DATABASE_PATH=/data/tabdecay.sqlite
VOLUME /data
EXPOSE 8787
CMD ["node", "server/src/main.ts"]
