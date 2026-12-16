ARG BUILD_FROM
FROM node:24-alpine

WORKDIR /app
COPY app/ /app/
COPY CHANGELOG.md /app/CHANGELOG.md

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=8099

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
