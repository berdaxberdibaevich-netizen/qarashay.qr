# QARASHAY: works on any host that runs Docker (Render, Railway, Fly.io, a VPS).
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# orders live here: mount a persistent disk/volume at /data
ENV DB_FILE=/data/qarashay.db
EXPOSE 3000
CMD ["node", "index.js"]
