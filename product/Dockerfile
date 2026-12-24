FROM node:24-bookworm-slim
WORKDIR /srv/idle
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir /data && chown node:node /data
COPY *.mjs ./
COPY web web
ENV IDLE_DATA=/data IDLE_CONTAINER=1
USER node
EXPOSE 3030
CMD ["node","server.mjs"]
