FROM node:20-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -r /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.cjs ./
USER node
CMD ["node","worker.cjs"]
