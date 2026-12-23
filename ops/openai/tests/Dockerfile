# This image contains only the local test runtime. No production config, TLS material or proof.
FROM node:24.19.0-bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    nginx apache2 openssl ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && a2enmod headers && a2dissite 000-default
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
WORKDIR /tests
CMD ["node", "tests/test-proxy.mjs"]
