FROM node@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df
WORKDIR /work
COPY package.json package-lock.json ./
RUN npm ci --no-fund --ignore-scripts --no-audit --fetch-retries 2 && mkdir /runtime && cp package*.json /runtime/ && cd /runtime && npm ci --offline --omit=dev --ignore-scripts --no-audit --no-fund
WORKDIR /work
