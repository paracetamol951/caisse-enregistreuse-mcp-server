FROM node:24.19.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends logrotate python3 gzip \
    && npm install --global --ignore-scripts --no-audit --no-fund pm2@5.4.0
ENV PM2_HOME=/root/.pm2
WORKDIR /test
CMD ["python3", "-B", "tests/check.py"]
