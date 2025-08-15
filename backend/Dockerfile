FROM node:20-bookworm-slim
WORKDIR /usr/src/app
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 build-essential ca-certificates sqlite3 && \
    rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /data && chmod 0777 /data
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
